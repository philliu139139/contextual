import {
  GlobalWorkerOptions,
  TextLayer,
  getDocument,
  type PDFDocumentProxy,
  type PDFDocumentLoadingTask,
  type PDFPageProxy
} from 'pdfjs-dist';
import { getOcrBackend } from '../core/ocr';
import { getSettings, type UserSettings } from '../core/settings';
import { resolveUiLanguage, t } from '../core/i18n';
import './viewer.css';

GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf/pdf.worker.min.mjs');

const CMAP_URL = chrome.runtime.getURL('pdf/cmaps/');
const STANDARD_FONT_URL = chrome.runtime.getURL('pdf/standard_fonts/');
const WASM_URL = chrome.runtime.getURL('pdf/wasm/');
const RENDER_MARGIN = '900px 0px';

type ZoomMode = 'fit' | number;

interface PageRecord {
  pageNumber: number;
  wrapper: HTMLElement;
  canvas: HTMLCanvasElement;
  textLayer: HTMLElement;
  page?: PDFPageProxy;
  renderTask?: { cancel: () => void };
  renderToken: number;
  renderedScale: number;
}

const viewerEl = document.getElementById('viewer') as HTMLElement;
const pagesEl = document.getElementById('pages') as HTMLElement;
const emptyEl = document.getElementById('empty') as HTMLElement;
const fileInput = document.getElementById('fileInput') as HTMLInputElement;
const pageNumberInput = document.getElementById('pageNumber') as HTMLInputElement;
const pageCountEl = document.getElementById('pageCount') as HTMLElement;
const zoomSelect = document.getElementById('zoom') as HTMLSelectElement;
const statusEl = document.getElementById('status') as HTMLElement;
const loadRemoteButton = document.getElementById('loadRemote') as HTMLButtonElement;

let pdf: PDFDocumentProxy | null = null;
let loadingTask: PDFDocumentLoadingTask | null = null;
let settings: UserSettings;
let zoom: ZoomMode = 'fit';
let sourceUrl = '';
let sourceTitle = '';
let pages: PageRecord[] = [];
let currentPage = 1;
let observer: IntersectionObserver | null = null;
let requestedFile = new URLSearchParams(window.location.search).get('file') ?? '';
let remoteUrl: URL | null = null;

function setStatus(message: string): void {
  statusEl.textContent = message;
}

function sourceForLocalFile(file: File): string {
  return `file:${file.name}`;
}

function applyDocumentMetadata(title: string, url: string): void {
  sourceTitle = title;
  sourceUrl = url;
  document.title = `${title} - zh-ext PDF`;
  document.documentElement.dataset.pdfSourceUrl = url;
  document.documentElement.dataset.pdfSourceTitle = title;
}

function parseRemoteUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

async function ensureOriginPermission(url: URL): Promise<boolean> {
  const origin = `${url.origin}/*`;
  try {
    if (await chrome.permissions.contains({ origins: [origin] })) return true;
    return await chrome.permissions.request({ origins: [origin] });
  } catch {
    return false;
  }
}

async function fetchPdfBytes(url: URL): Promise<ArrayBuffer> {
  const response = await fetch(url.href);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.arrayBuffer();
}

async function loadRemote(url: URL): Promise<void> {
  if (!(await ensureOriginPermission(url))) {
    setStatus(t('pdfPermissionDenied', settings.uiLang));
    return;
  }
  setStatus(t('pdfLoading', settings.uiLang));
  try {
    const data = await fetchPdfBytes(url);
    await openDocument({ data, url: url.href, title: url.pathname.split('/').pop() || url.hostname });
  } catch (error) {
    setStatus(`${t('pdfLoadFailed', settings.uiLang)} ${error instanceof Error ? error.message : ''}`);
  }
}

async function canAccessOrigin(url: URL): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [`${url.origin}/*`] });
  } catch {
    return false;
  }
}

async function openDocument(input: {
  data: ArrayBuffer;
  url: string;
  title: string;
}): Promise<void> {
  setStatus(t('pdfLoading', settings.uiLang));
  await loadingTask?.destroy();
  loadingTask = null;
  pages = [];
  pagesEl.replaceChildren();
  emptyEl.hidden = true;
  const documentOptions = {
    data: input.data,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_URL,
    wasmUrl: WASM_URL,
    useWorkerFetch: true,
    isEvalSupported: false
  } as Parameters<typeof getDocument>[0] & { isEvalSupported: boolean };
  loadingTask = getDocument(documentOptions);
  pdf = await loadingTask.promise;
  const metadata = await pdf.getMetadata().catch(() => null);
  const infoTitle = metadata?.info && 'Title' in metadata.info ? String(metadata.info.Title ?? '') : '';
  applyDocumentMetadata(infoTitle.trim() || input.title, input.url);
  pageCountEl.textContent = String(pdf.numPages);
  pageNumberInput.max = String(pdf.numPages);
  pageNumberInput.value = '1';
  currentPage = 1;
  buildPageShells(pdf.numPages);
  observePages();
  await layoutPages(true);
  setStatus('');
  await renderPage(1);
}

function buildPageShells(count: number): void {
  pages = [];
  const fragment = document.createDocumentFragment();
  for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
    const wrapper = document.createElement('section');
    wrapper.className = 'pdf-page';
    wrapper.dataset.pageNumber = String(pageNumber);
    wrapper.setAttribute('aria-label', `Page ${pageNumber}`);
    wrapper.style.setProperty('--scale-factor', '1');
    const loading = document.createElement('div');
    loading.className = 'page-loading';
    loading.textContent = '…';
    const canvas = document.createElement('canvas');
    const textLayer = document.createElement('div');
    textLayer.className = 'textLayer';
    wrapper.append(loading, canvas, textLayer);
    fragment.append(wrapper);
    pages.push({ pageNumber, wrapper, canvas, textLayer, renderToken: 0, renderedScale: 0 });
  }
  pagesEl.append(fragment);
}

function observePages(): void {
  observer?.disconnect();
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const record = pages.find((item) => item.wrapper === entry.target);
      if (record) void renderPage(record.pageNumber);
    }
  }, { root: null, rootMargin: RENDER_MARGIN });
  for (const record of pages) observer.observe(record.wrapper);
}

function fitScale(record: PageRecord): number {
  const width = record.page?.getViewport({ scale: 1 }).width ?? 612;
  return Math.max(0.25, Math.min(3, (viewerEl.clientWidth - 32) / width));
}

async function layoutPages(force = false): Promise<void> {
  if (!pdf) return;
  await Promise.all(pages.map(async (record) => {
    record.page ??= await pdf!.getPage(record.pageNumber);
    const scale = zoom === 'fit' ? fitScale(record) : zoom;
    const viewport = record.page.getViewport({ scale });
    record.wrapper.style.setProperty('--scale-factor', String(scale));
    record.wrapper.style.width = `${Math.floor(viewport.width)}px`;
    record.wrapper.style.height = `${Math.floor(viewport.height)}px`;
    if (force || Math.abs(record.renderedScale - scale) > 0.001) {
      record.renderedScale = 0;
      record.renderTask?.cancel();
    }
  }));
  const visible = pages.find((record) => {
    const rect = record.wrapper.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight;
  });
  if (visible) await renderPage(visible.pageNumber);
}

async function renderPage(pageNumber: number): Promise<void> {
  if (!pdf) return;
  const record = pages[pageNumber - 1];
  if (!record) return;
  const token = ++record.renderToken;
  const page = record.page ?? await pdf.getPage(pageNumber);
  record.page = page;
  const scale = zoom === 'fit' ? fitScale(record) : zoom;
  if (record.renderedScale === scale && record.canvas.width > 0) return;

  record.renderTask?.cancel();
  record.wrapper.querySelector('.page-loading')?.remove();
  record.wrapper.querySelector('.scan-note')?.remove();
  const viewport = page.getViewport({ scale });
  const ratio = window.devicePixelRatio || 1;
  const canvas = record.canvas;
  const context = canvas.getContext('2d');
  if (!context) return;
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  record.wrapper.style.setProperty('--scale-factor', String(scale));
  record.wrapper.style.width = canvas.style.width;
  record.wrapper.style.height = canvas.style.height;
  record.textLayer.replaceChildren();

  const task = page.render({
    canvas: null,
    canvasContext: context,
    viewport,
    transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0]
  });
  record.renderTask = task;
  try {
    await task.promise;
  } catch (error) {
    if (token === record.renderToken && !(error instanceof Error && error.name === 'RenderingCancelledException')) {
      setStatus(`${t('pdfRenderFailed', settings.uiLang)} ${error instanceof Error ? error.message : ''}`);
    }
    return;
  }
  if (token !== record.renderToken) return;

  const textContent = await page.getTextContent();
  if (token !== record.renderToken) return;
  if (textContent.items.length === 0) {
    showScanNote(record);
    return;
  }
  const textLayer = new TextLayer({ textContentSource: textContent, container: record.textLayer, viewport });
  await textLayer.render();
  if (token !== record.renderToken) return;
  record.renderedScale = scale;
}

function showScanNote(record: PageRecord): void {
  record.textLayer.replaceChildren();
  const note = document.createElement('div');
  note.className = 'scan-note';
  note.textContent = t('pdfNoText', settings.uiLang);
  record.wrapper.append(note);
  const backend = getOcrBackend();
  if (backend) {
    // TODO(M4-D): wire the OCR backend to a "Recognize page" action when it ships.
    note.title = 'OCR backend available';
  }
}

async function openLocalFile(file: File): Promise<void> {
  try {
    const data = await file.arrayBuffer();
    await openDocument({ data, url: sourceForLocalFile(file), title: file.name });
  } catch (error) {
    setStatus(`${t('pdfLoadFailed', settings.uiLang)} ${error instanceof Error ? error.message : ''}`);
  }
}

async function goToPage(pageNumber: number): Promise<void> {
  if (!pdf) return;
  const next = Math.max(1, Math.min(pdf.numPages, Math.floor(pageNumber) || 1));
  currentPage = next;
  pageNumberInput.value = String(next);
  const record = pages[next - 1];
  record?.wrapper.scrollIntoView({ block: 'start', behavior: 'smooth' });
  await renderPage(next);
}

function renderUiText(): void {
  const lang = settings.uiLang;
  document.documentElement.lang = lang;
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (key) element.textContent = t(key, lang);
  });
  if (!sourceTitle) document.title = t('pdfReaderTitle', lang);
}

function bindControls(): void {
  const openLocal = () => fileInput.click();
  document.getElementById('openFile')?.addEventListener('click', openLocal);
  document.getElementById('emptyOpenFile')?.addEventListener('click', openLocal);
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void openLocalFile(file);
  });
  document.getElementById('prevPage')?.addEventListener('click', () => {
    void goToPage(currentPage - 1);
  });
  document.getElementById('nextPage')?.addEventListener('click', () => {
    void goToPage(currentPage + 1);
  });
  pageNumberInput.addEventListener('change', () => {
    void goToPage(Number(pageNumberInput.value));
  });
  zoomSelect.addEventListener('change', () => {
    zoom = zoomSelect.value === 'fit' ? 'fit' : Number(zoomSelect.value);
    void layoutPages(true);
  });
  loadRemoteButton.addEventListener('click', () => {
    if (remoteUrl) void loadRemote(remoteUrl);
  });
  window.addEventListener('resize', () => {
    if (zoom === 'fit') void layoutPages(true);
  });
  window.addEventListener('scroll', () => {
    let nearest = pages[0];
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const record of pages) {
      const distance = Math.abs(record.wrapper.getBoundingClientRect().top - 16);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = record;
      }
    }
    if (nearest) {
      currentPage = nearest.pageNumber;
      pageNumberInput.value = String(currentPage);
    }
  }, { passive: true });
}

async function init(): Promise<void> {
  settings = await getSettings();
  renderUiText();
  bindControls();
  if (new URLSearchParams(window.location.search).get('permission') === 'denied') {
    setStatus(t('pdfPermissionDenied', settings.uiLang));
  }
  if (!requestedFile) return;
  const url = parseRemoteUrl(requestedFile);
  if (!url) {
    setStatus(t('pdfInvalidUrl', settings.uiLang));
    return;
  }
  remoteUrl = url;
  if (await canAccessOrigin(url)) {
    await loadRemote(url);
  } else {
    loadRemoteButton.hidden = false;
    setStatus(t('pdfRemoteNeedsAccess', settings.uiLang));
  }
}

void init();
