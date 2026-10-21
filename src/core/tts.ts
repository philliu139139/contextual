import { speak } from './tts/index';

export async function speakText(text: string, lang = 'zh-CN', rate = 1.0): Promise<void> {
  await speak(text, { lang: lang === 'zh-TW' ? 'zh-TW' : 'zh-CN', rate });
}
