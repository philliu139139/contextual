"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var fs_1 = require("fs");
var path_1 = require("path");
var zlib_1 = require("zlib");
var RAW_GZ = path_1.default.join(__dirname, '../data/raw/cedict_1_0_ts_utf-8_mdbg.txt.gz');
var OUT_DIR = path_1.default.join(__dirname, '../public/dict');
var OUT_JSON = path_1.default.join(OUT_DIR, 'cedict.json');
var OUT_GZ = path_1.default.join(OUT_DIR, 'cedict.json.gz');
function main() {
    var checkOnly = process.argv.includes('--check-only');
    if (checkOnly) {
        if (fs_1.default.existsSync(OUT_JSON) || fs_1.default.existsSync(OUT_GZ)) {
            console.log('Dictionary artifacts exist.');
            process.exit(0);
        }
        else {
            console.log('Dictionary artifacts missing.');
            process.exit(1);
        }
    }
    console.log('Building dictionary from CC-CEDICT...');
    if (!fs_1.default.existsSync(RAW_GZ)) {
        console.error('Raw CEDICT not found at', RAW_GZ);
        process.exit(1);
    }
    var fileBuffer = fs_1.default.readFileSync(RAW_GZ);
    var uncompressed = zlib_1.default.gunzipSync(fileBuffer).toString('utf-8');
    var lines = uncompressed.split('\n');
    var entries = [];
    for (var _i = 0, lines_1 = lines; _i < lines_1.length; _i++) {
        var line = lines_1[_i];
        line = line.trim();
        if (!line || line.startsWith('#'))
            continue;
        var bracketOpen = line.indexOf('[');
        var bracketClose = line.indexOf(']', bracketOpen);
        var slashOpen = line.indexOf('/', bracketClose);
        var slashClose = line.lastIndexOf('/');
        if (bracketOpen > 0 && bracketClose > bracketOpen && slashOpen > bracketClose && slashClose > slashOpen) {
            var head = line.slice(0, bracketOpen).trim();
            var space = head.indexOf(' ');
            if (space === -1)
                continue;
            var trad = head.slice(0, space);
            var simp = head.slice(space + 1);
            var pinyin = line.slice(bracketOpen + 1, bracketClose);
            var defsStr = line.slice(slashOpen + 1, slashClose);
            var defs = defsStr.split('/').map(function (d) { return d.trim(); }).filter(Boolean);
            entries.push({ t: trad, s: simp, p: pinyin, d: defs });
        }
    }
    if (!fs_1.default.existsSync(OUT_DIR)) {
        fs_1.default.mkdirSync(OUT_DIR, { recursive: true });
    }
    var jsonStr = JSON.stringify(entries);
    fs_1.default.writeFileSync(OUT_JSON, jsonStr, 'utf-8');
    var gzipped = zlib_1.default.gzipSync(jsonStr);
    fs_1.default.writeFileSync(OUT_GZ, gzipped);
    console.log("Successfully built dictionary: ".concat(entries.length, " entries."));
    console.log("JSON size: ".concat((jsonStr.length / 1024 / 1024).toFixed(2), " MB"));
    console.log("Gzipped JSON size: ".concat((gzipped.length / 1024 / 1024).toFixed(2), " MB"));
}
main();
