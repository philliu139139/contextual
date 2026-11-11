// align-click-card: after click + real proxy-shaped align, card shows EN with hit highlight.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const fixture = {"paragraph": "在先秦两汉文献中，「茶」尚未作为独立字广泛使用。", "tokens": [{"i": 0, "w": "在"}, {"i": 1, "w": "先秦"}, {"i": 2, "w": "两汉"}, {"i": 3, "w": "文献"}, {"i": 4, "w": "中"}, {"i": 5, "w": "，"}, {"i": 6, "w": "「"}, {"i": 7, "w": "茶"}, {"i": 8, "w": "」"}, {"i": 9, "w": "尚未"}, {"i": 10, "w": "作为"}, {"i": 11, "w": "独立"}, {"i": 12, "w": "字"}, {"i": 13, "w": "广泛"}, {"i": 14, "w": "使用"}, {"i": 15, "w": "。"}], "translation": "In pre-Qin and Han dynasty texts, the character \"茶\" (tea) had not yet been widely used as an independent character.", "links": [{"t": "0", "e": "In", "span": [0, 2], "status": "ok"}, {"t": "1", "e": "pre-Qin", "span": [3, 10], "status": "ok"}, {"t": "2", "e": "and Han dynasty", "span": [11, 26], "status": "ok"}, {"t": "3", "e": "texts", "span": [27, 32], "status": "ok"}, {"t": "4", "e": "", "span": null, "status": "implicit"}, {"t": "5", "e": "", "span": null, "status": "implicit"}, {"t": "6", "e": "", "span": null, "status": "implicit"}, {"t": "7", "e": "", "span": null, "status": "待确认"}, {"t": "8", "e": "", "span": null, "status": "implicit"}, {"t": "9", "e": "had not yet been", "span": [58, 74], "status": "ok"}, {"t": "10", "e": "as", "span": [87, 89], "status": "ok"}, {"t": "11", "e": "independent", "span": [93, 104], "status": "ok"}, {"t": "12", "e": "character", "span": [105, 114], "status": "ok"}, {"t": "13", "e": "widely", "span": [75, 81], "status": "ok"}, {"t": "14", "e": "used", "span": [82, 86], "status": "ok"}, {"t": "15", "e": "", "span": null, "status": "implicit"}]};
const longFixture = {"paragraph": "關於「茶」字語音與詞源的跨語言傳播，語言學界部分學者（如汪鋒、魏久喬及沙加爾等）透過歷史比較法與語言地理學考證，提出「茶」的早期發音（上古漢語假定為lra，中古漢語演變為dræ）極可能源自漢藏語系藏緬語族的緬彝語群。研究指出，原始藏緬語中表示「葉子」的詞根 s-la，在彝語等藏緬語族語言中經歷了內部語義創新，演變為表示「茶」的la類詞彙，此為該詞根的最早源頭。相對地，相鄰的侗台語族（如傣語）及孟高棉語族（如布朗語與佤語）中表示「茶」的la類詞，在形式與對應關係上均顯示出外部借詞的特徵，而非其語言內部的自主創新。其中，傣語借入緬彝語群的la後，再進一步傳播至當地的孟高棉語族語言。因此推測，現行漢語及西南多個少數民族語言中表意為「茶」的la類詞彙，核心源頭均指向緬彝語群。該詞彙透過區域語言接觸傳入漢語後，最終演化為現代漢語廣泛使用的「茶」字。", "tokens": [{"i": 0, "w": "關於"}, {"i": 1, "w": "「"}, {"i": 2, "w": "茶"}, {"i": 3, "w": "」"}, {"i": 4, "w": "字"}, {"i": 5, "w": "語音"}, {"i": 6, "w": "與"}, {"i": 7, "w": "詞源"}, {"i": 8, "w": "的"}, {"i": 9, "w": "跨"}, {"i": 10, "w": "語言"}, {"i": 11, "w": "傳播"}, {"i": 12, "w": "，"}, {"i": 13, "w": "語言學"}, {"i": 14, "w": "界"}, {"i": 15, "w": "部分"}, {"i": 16, "w": "學者"}, {"i": 17, "w": "（"}, {"i": 18, "w": "如"}, {"i": 19, "w": "汪"}, {"i": 20, "w": "鋒"}, {"i": 21, "w": "、"}, {"i": 22, "w": "魏"}, {"i": 23, "w": "久"}, {"i": 24, "w": "喬"}, {"i": 25, "w": "及"}, {"i": 26, "w": "沙"}, {"i": 27, "w": "加"}, {"i": 28, "w": "爾"}, {"i": 29, "w": "等"}, {"i": 30, "w": "）"}, {"i": 31, "w": "透過"}, {"i": 32, "w": "歷史"}, {"i": 33, "w": "比較"}, {"i": 34, "w": "法"}, {"i": 35, "w": "與"}, {"i": 36, "w": "語言"}, {"i": 37, "w": "地理學"}, {"i": 38, "w": "考證"}, {"i": 39, "w": "，"}, {"i": 40, "w": "提出"}, {"i": 41, "w": "「"}, {"i": 42, "w": "茶"}, {"i": 43, "w": "」"}, {"i": 44, "w": "的"}, {"i": 45, "w": "早期"}, {"i": 46, "w": "發音"}, {"i": 47, "w": "（"}, {"i": 48, "w": "上古"}, {"i": 49, "w": "漢語"}, {"i": 50, "w": "假定"}, {"i": 51, "w": "為"}, {"i": 52, "w": "l"}, {"i": 53, "w": "r"}, {"i": 54, "w": "a"}, {"i": 55, "w": "，"}, {"i": 56, "w": "中古"}, {"i": 57, "w": "漢語"}, {"i": 58, "w": "演變"}, {"i": 59, "w": "為"}, {"i": 60, "w": "d"}, {"i": 61, "w": "r"}, {"i": 62, "w": "æ"}, {"i": 63, "w": "）"}, {"i": 64, "w": "極"}, {"i": 65, "w": "可能"}, {"i": 66, "w": "源自"}, {"i": 67, "w": "漢"}, {"i": 68, "w": "藏"}, {"i": 69, "w": "語系"}, {"i": 70, "w": "藏"}, {"i": 71, "w": "緬"}, {"i": 72, "w": "語族"}, {"i": 73, "w": "的"}, {"i": 74, "w": "緬"}, {"i": 75, "w": "彝"}, {"i": 76, "w": "語"}, {"i": 77, "w": "群"}, {"i": 78, "w": "。"}, {"i": 79, "w": "研究"}, {"i": 80, "w": "指出"}, {"i": 81, "w": "，"}, {"i": 82, "w": "原始"}, {"i": 83, "w": "藏"}, {"i": 84, "w": "緬"}, {"i": 85, "w": "語"}, {"i": 86, "w": "中"}, {"i": 87, "w": "表示"}, {"i": 88, "w": "「"}, {"i": 89, "w": "葉子"}, {"i": 90, "w": "」"}, {"i": 91, "w": "的"}, {"i": 92, "w": "詞"}, {"i": 93, "w": "根"}, {"i": 94, "w": " "}, {"i": 95, "w": "s"}, {"i": 96, "w": "-"}, {"i": 97, "w": "l"}, {"i": 98, "w": "a"}, {"i": 99, "w": "，"}, {"i": 100, "w": "在"}, {"i": 101, "w": "彝"}, {"i": 102, "w": "語"}, {"i": 103, "w": "等"}, {"i": 104, "w": "藏"}, {"i": 105, "w": "緬"}, {"i": 106, "w": "語族"}, {"i": 107, "w": "語言"}, {"i": 108, "w": "中"}, {"i": 109, "w": "經歷"}, {"i": 110, "w": "了"}, {"i": 111, "w": "內部"}, {"i": 112, "w": "語義"}, {"i": 113, "w": "創"}, {"i": 114, "w": "新"}, {"i": 115, "w": "，"}, {"i": 116, "w": "演變"}, {"i": 117, "w": "為"}, {"i": 118, "w": "表示"}, {"i": 119, "w": "「"}, {"i": 120, "w": "茶"}, {"i": 121, "w": "」"}, {"i": 122, "w": "的"}, {"i": 123, "w": "l"}, {"i": 124, "w": "a"}, {"i": 125, "w": "類"}, {"i": 126, "w": "詞彙"}, {"i": 127, "w": "，"}, {"i": 128, "w": "此"}, {"i": 129, "w": "為"}, {"i": 130, "w": "該"}, {"i": 131, "w": "詞"}, {"i": 132, "w": "根"}, {"i": 133, "w": "的"}, {"i": 134, "w": "最"}, {"i": 135, "w": "早"}, {"i": 136, "w": "源頭"}, {"i": 137, "w": "。"}, {"i": 138, "w": "相對"}, {"i": 139, "w": "地"}, {"i": 140, "w": "，"}, {"i": 141, "w": "相鄰"}, {"i": 142, "w": "的"}, {"i": 143, "w": "侗"}, {"i": 144, "w": "台語"}, {"i": 145, "w": "族"}, {"i": 146, "w": "（"}, {"i": 147, "w": "如"}, {"i": 148, "w": "傣"}, {"i": 149, "w": "語"}, {"i": 150, "w": "）"}, {"i": 151, "w": "及"}, {"i": 152, "w": "孟"}, {"i": 153, "w": "高棉"}, {"i": 154, "w": "語族"}, {"i": 155, "w": "（"}, {"i": 156, "w": "如"}, {"i": 157, "w": "布朗"}, {"i": 158, "w": "語"}, {"i": 159, "w": "與"}, {"i": 160, "w": "佤"}, {"i": 161, "w": "語"}, {"i": 162, "w": "）"}, {"i": 163, "w": "中"}, {"i": 164, "w": "表示"}, {"i": 165, "w": "「"}, {"i": 166, "w": "茶"}, {"i": 167, "w": "」"}, {"i": 168, "w": "的"}, {"i": 169, "w": "l"}, {"i": 170, "w": "a"}, {"i": 171, "w": "類"}, {"i": 172, "w": "詞"}, {"i": 173, "w": "，"}, {"i": 174, "w": "在"}, {"i": 175, "w": "形式"}, {"i": 176, "w": "與"}, {"i": 177, "w": "對應"}, {"i": 178, "w": "關"}, {"i": 179, "w": "係"}, {"i": 180, "w": "上"}, {"i": 181, "w": "均"}, {"i": 182, "w": "顯示"}, {"i": 183, "w": "出"}, {"i": 184, "w": "外部"}, {"i": 185, "w": "借"}, {"i": 186, "w": "詞"}, {"i": 187, "w": "的"}, {"i": 188, "w": "特徵"}, {"i": 189, "w": "，"}, {"i": 190, "w": "而"}, {"i": 191, "w": "非"}, {"i": 192, "w": "其"}, {"i": 193, "w": "語言"}, {"i": 194, "w": "內部"}, {"i": 195, "w": "的"}, {"i": 196, "w": "自主"}, {"i": 197, "w": "創"}, {"i": 198, "w": "新"}, {"i": 199, "w": "。"}, {"i": 200, "w": "其中"}, {"i": 201, "w": "，"}, {"i": 202, "w": "傣"}, {"i": 203, "w": "語"}, {"i": 204, "w": "借"}, {"i": 205, "w": "入"}, {"i": 206, "w": "緬"}, {"i": 207, "w": "彝"}, {"i": 208, "w": "語"}, {"i": 209, "w": "群"}, {"i": 210, "w": "的"}, {"i": 211, "w": "l"}, {"i": 212, "w": "a"}, {"i": 213, "w": "後"}, {"i": 214, "w": "，"}, {"i": 215, "w": "再"}, {"i": 216, "w": "進一步"}, {"i": 217, "w": "傳播"}, {"i": 218, "w": "至"}, {"i": 219, "w": "當地"}, {"i": 220, "w": "的"}, {"i": 221, "w": "孟"}, {"i": 222, "w": "高棉"}, {"i": 223, "w": "語族"}, {"i": 224, "w": "語言"}, {"i": 225, "w": "。"}, {"i": 226, "w": "因此"}, {"i": 227, "w": "推測"}, {"i": 228, "w": "，"}, {"i": 229, "w": "現行"}, {"i": 230, "w": "漢語"}, {"i": 231, "w": "及"}, {"i": 232, "w": "西南"}, {"i": 233, "w": "多個"}, {"i": 234, "w": "少數民族"}, {"i": 235, "w": "語言"}, {"i": 236, "w": "中"}, {"i": 237, "w": "表意"}, {"i": 238, "w": "為"}, {"i": 239, "w": "「"}, {"i": 240, "w": "茶"}, {"i": 241, "w": "」"}, {"i": 242, "w": "的"}, {"i": 243, "w": "l"}, {"i": 244, "w": "a"}, {"i": 245, "w": "類"}, {"i": 246, "w": "詞彙"}, {"i": 247, "w": "，"}, {"i": 248, "w": "核心"}, {"i": 249, "w": "源頭"}, {"i": 250, "w": "均"}, {"i": 251, "w": "指向"}, {"i": 252, "w": "緬"}, {"i": 253, "w": "彝"}, {"i": 254, "w": "語"}, {"i": 255, "w": "群"}, {"i": 256, "w": "。"}, {"i": 257, "w": "該"}, {"i": 258, "w": "詞彙"}, {"i": 259, "w": "透過"}, {"i": 260, "w": "區域"}, {"i": 261, "w": "語言"}, {"i": 262, "w": "接觸"}, {"i": 263, "w": "傳入"}, {"i": 264, "w": "漢語"}, {"i": 265, "w": "後"}, {"i": 266, "w": "，"}, {"i": 267, "w": "最終"}, {"i": 268, "w": "演化"}, {"i": 269, "w": "為"}, {"i": 270, "w": "現代"}, {"i": 271, "w": "漢語"}, {"i": 272, "w": "廣泛"}, {"i": 273, "w": "使用"}, {"i": 274, "w": "的"}, {"i": 275, "w": "「"}, {"i": 276, "w": "茶"}, {"i": 277, "w": "」"}, {"i": 278, "w": "字"}, {"i": 279, "w": "。"}], "translation": "Regarding the cross-linguistic transmission of the pronunciation and etymology of the Chinese character \"茶\" (tea), some scholars in linguistics—including Wang Feng, Wei Jiuqiao, and Laurent Sagart—have proposed, through the historical comparative method and linguistic geography, that the early pronunciation of \"茶\" (reconstructed as *lra in Old Chinese, evolving to *dræ in Middle Chinese) most likely originated from the Burmo-Yi branch of the Tibeto-Burman family within the Sino-Tibetan language family. Research indicates that the Proto-Tibeto-Burman root *s-la, meaning \"leaf,\" underwent internal semantic innovation in languages such as Yi within the Tibeto-Burman group, evolving into la-type words meaning \"tea,\" which represents the earliest source of this root. By contrast, la-type words for \"tea\" in neighboring Tai-Kadai languages (such as Dai) and Mon-Khmer languages (such as Blang and Wa) exhibit features of external borrowing in their forms and correspondences, rather than independent innovation within those languages. The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages. It is therefore inferred that the la-type words meaning \"tea\" in present-day Chinese and in various southwestern minority languages ultimately trace their core origin to the Burmo-Yi group. After entering Chinese through regional language contact, this word eventually evolved into the widely used character \"茶\" in modern Chinese.", "links": [{"t": "0", "e": "Regarding", "span": [0, 9], "status": "ok"}, {"t": "1", "e": "\"", "span": [582, 583], "status": "ok"}, {"t": "2", "e": "茶", "span": [1470, 1471], "status": "ok"}, {"t": "3", "e": "\"", "span": [582, 583], "status": "ok"}, {"t": "4", "e": "character", "span": [1459, 1468], "status": "ok"}, {"t": "5", "e": "pronunciation", "span": [51, 64], "status": "ok"}, {"t": "6", "e": "and", "span": [65, 68], "status": "ok"}, {"t": "7", "e": "etymology", "span": [69, 78], "status": "ok"}, {"t": "8", "e": "of", "span": [79, 81], "status": "ok"}, {"t": "9", "e": "cross-linguistic", "span": [14, 30], "status": "ok"}, {"t": "10", "e": "language", "span": [491, 499], "status": "ok"}, {"t": "11", "e": "transmission", "span": [31, 43], "status": "ok"}, {"t": "12", "e": ",", "span": [113, 114], "status": "ok"}, {"t": "13", "e": "linguistics", "span": [132, 143], "status": "ok"}, {"t": "14", "e": "", "span": null, "status": "implicit"}, {"t": "15", "e": "some", "span": [115, 119], "status": "ok"}, {"t": "16", "e": "scholars", "span": [120, 128], "status": "ok"}, {"t": "17", "e": "", "span": null, "status": "implicit"}, {"t": "18", "e": "including", "span": [144, 153], "status": "ok"}, {"t": "19", "e": "Wang", "span": [154, 158], "status": "ok"}, {"t": "20", "e": "Feng", "span": [159, 163], "status": "ok"}, {"t": "21", "e": ",", "span": [113, 114], "status": "ok"}, {"t": "22", "e": "Wei", "span": [165, 168], "status": "ok"}, {"t": "23", "e": "Jiuqiao", "span": [169, 176], "status": "ok"}, {"t": "24", "e": "Jiuqiao", "span": [169, 176], "status": "ok"}, {"t": "25", "e": "and", "span": [178, 181], "status": "ok"}, {"t": "26", "e": "Laurent", "span": [182, 189], "status": "ok"}, {"t": "27", "e": "", "span": null, "status": "implicit"}, {"t": "28", "e": "Sagart", "span": [190, 196], "status": "ok"}, {"t": "29", "e": "including", "span": [144, 153], "status": "ok"}, {"t": "30", "e": "", "span": null, "status": "implicit"}, {"t": "31", "e": "through", "span": [212, 219], "status": "ok"}, {"t": "32", "e": "historical", "span": [224, 234], "status": "ok"}, {"t": "33", "e": "comparative", "span": [235, 246], "status": "ok"}, {"t": "34", "e": "method", "span": [247, 253], "status": "ok"}, {"t": "35", "e": "and", "span": [254, 257], "status": "ok"}, {"t": "36", "e": "linguistic", "span": [258, 268], "status": "ok"}, {"t": "37", "e": "geography", "span": [269, 278], "status": "ok"}, {"t": "38", "e": "have proposed", "span": [197, 210], "status": "ok"}, {"t": "39", "e": "", "span": null, "status": "implicit"}, {"t": "40", "e": "have proposed", "span": [197, 210], "status": "ok"}, {"t": "41", "e": "", "span": null, "status": "implicit"}, {"t": "42", "e": "\"茶\" (tea)", "span": [104, 113], "status": "ok"}, {"t": "43", "e": "", "span": null, "status": "implicit"}, {"t": "44", "e": "of", "span": [309, 311], "status": "ok"}, {"t": "45", "e": "early", "span": [289, 294], "status": "ok"}, {"t": "46", "e": "pronunciation", "span": [295, 308], "status": "ok"}, {"t": "47", "e": "", "span": null, "status": "implicit"}, {"t": "48", "e": "Old", "span": [342, 345], "status": "ok"}, {"t": "49", "e": "Chinese", "span": [346, 353], "status": "ok"}, {"t": "50", "e": "reconstructed", "span": [317, 330], "status": "ok"}, {"t": "51", "e": "as", "span": [331, 333], "status": "ok"}, {"t": "52", "e": "*lra", "span": [334, 338], "status": "ok"}, {"t": "53", "e": "*lra", "span": [334, 338], "status": "ok"}, {"t": "54", "e": "*lra", "span": [334, 338], "status": "ok"}, {"t": "55", "e": "", "span": null, "status": "implicit"}, {"t": "56", "e": "Middle", "span": [375, 381], "status": "ok"}, {"t": "57", "e": "Chinese", "span": [382, 389], "status": "ok"}, {"t": "58", "e": "evolving", "span": [679, 687], "status": "ok"}, {"t": "59", "e": "to", "span": [1328, 1330], "status": "ok"}, {"t": "60", "e": "", "span": null, "status": "待确认"}, {"t": "61", "e": "", "span": null, "status": "待确认"}, {"t": "62", "e": "", "span": null, "status": "待确认"}, {"t": "63", "e": "", "span": null, "status": "待确认"}, {"t": "64", "e": "most", "span": [391, 395], "status": "ok"}, {"t": "65", "e": "likely", "span": [396, 402], "status": "ok"}, {"t": "66", "e": "originated from", "span": [403, 418], "status": "ok"}, {"t": "67", "e": "Sino", "span": [478, 482], "status": "ok"}, {"t": "68", "e": "Tibetan", "span": [483, 490], "status": "ok"}, {"t": "69", "e": "language family", "span": [491, 506], "status": "ok"}, {"t": "70", "e": "Tibeto", "span": [542, 548], "status": "ok"}, {"t": "71", "e": "Burman", "span": [549, 555], "status": "ok"}, {"t": "72", "e": "family", "span": [460, 466], "status": "ok"}, {"t": "73", "e": "of", "span": [759, 761], "status": "ok"}, {"t": "74", "e": "Burmo", "span": [1078, 1083], "status": "ok"}, {"t": "75", "e": "Yi", "span": [1084, 1086], "status": "ok"}, {"t": "76", "e": "language", "span": [1391, 1399], "status": "ok"}, {"t": "77", "e": "group", "span": [672, 677], "status": "ok"}, {"t": "78", "e": "", "span": null, "status": "待确认"}, {"t": "79", "e": "Research", "span": [508, 516], "status": "ok"}, {"t": "80", "e": "indicates", "span": [517, 526], "status": "ok"}, {"t": "81", "e": "that", "span": [527, 531], "status": "ok"}, {"t": "82", "e": "", "span": null, "status": "implicit"}, {"t": "83", "e": "", "span": null, "status": "implicit"}, {"t": "84", "e": "", "span": null, "status": "implicit"}, {"t": "85", "e": "", "span": null, "status": "implicit"}, {"t": "86", "e": "", "span": null, "status": "implicit"}, {"t": "87", "e": "meaning", "span": [568, 575], "status": "ok"}, {"t": "88", "e": "", "span": null, "status": "implicit"}, {"t": "89", "e": "leaf", "span": [577, 581], "status": "ok"}, {"t": "90", "e": "", "span": null, "status": "implicit"}, {"t": "91", "e": "", "span": null, "status": "implicit"}, {"t": "92", "e": "", "span": null, "status": "implicit"}, {"t": "93", "e": "root", "span": [767, 771], "status": "ok"}, {"t": "94", "e": "", "span": null, "status": "待确认"}, {"t": "95", "e": "s-la", "span": [562, 566], "status": "ok"}, {"t": "96", "e": "s-la", "span": [562, 566], "status": "ok"}, {"t": "97", "e": "s-la", "span": [562, 566], "status": "ok"}, {"t": "98", "e": "s-la", "span": [562, 566], "status": "ok"}, {"t": "99", "e": "", "span": null, "status": "implicit"}, {"t": "100", "e": "in", "span": [623, 625], "status": "ok"}, {"t": "101", "e": "Yi", "span": [644, 646], "status": "ok"}, {"t": "102", "e": "", "span": null, "status": "implicit"}, {"t": "103", "e": "such as", "span": [846, 853], "status": "ok"}, {"t": "104", "e": "Tibeto-Burman", "span": [446, 459], "status": "ok"}, {"t": "105", "e": "Tibeto-Burman", "span": [446, 459], "status": "ok"}, {"t": "106", "e": "Tibeto-Burman", "span": [446, 459], "status": "ok"}, {"t": "107", "e": "languages", "span": [626, 635], "status": "ok"}, {"t": "108", "e": "", "span": null, "status": "implicit"}, {"t": "109", "e": "underwent", "span": [584, 593], "status": "ok"}, {"t": "110", "e": "", "span": null, "status": "implicit"}, {"t": "111", "e": "internal", "span": [594, 602], "status": "ok"}, {"t": "112", "e": "semantic", "span": [603, 611], "status": "ok"}, {"t": "113", "e": "innovation", "span": [612, 622], "status": "ok"}, {"t": "114", "e": "innovation", "span": [612, 622], "status": "ok"}, {"t": "115", "e": "", "span": null, "status": "implicit"}, {"t": "116", "e": "evolving", "span": [679, 687], "status": "ok"}, {"t": "117", "e": "into", "span": [688, 692], "status": "ok"}, {"t": "118", "e": "meaning", "span": [707, 714], "status": "ok"}, {"t": "119", "e": "\"", "span": [720, 721], "status": "ok"}, {"t": "120", "e": "tea", "span": [805, 808], "status": "ok"}, {"t": "121", "e": "\"", "span": [582, 583], "status": "ok"}, {"t": "122", "e": "", "span": null, "status": "implicit"}, {"t": "123", "e": "la", "span": [693, 695], "status": "ok"}, {"t": "124", "e": "la", "span": [693, 695], "status": "ok"}, {"t": "125", "e": "type", "span": [696, 700], "status": "ok"}, {"t": "126", "e": "words", "span": [701, 706], "status": "ok"}, {"t": "127", "e": ",", "span": [113, 114], "status": "ok"}, {"t": "128", "e": "this", "span": [762, 766], "status": "ok"}, {"t": "129", "e": "", "span": null, "status": "implicit"}, {"t": "130", "e": "", "span": null, "status": "implicit"}, {"t": "131", "e": "root", "span": [767, 771], "status": "ok"}, {"t": "132", "e": "root", "span": [767, 771], "status": "ok"}, {"t": "133", "e": "", "span": null, "status": "implicit"}, {"t": "134", "e": "earliest", "span": [743, 751], "status": "ok"}, {"t": "135", "e": "earliest", "span": [743, 751], "status": "ok"}, {"t": "136", "e": "source", "span": [752, 758], "status": "ok"}, {"t": "137", "e": "", "span": null, "status": "待确认"}, {"t": "138", "e": "By contrast", "span": [773, 784], "status": "ok"}, {"t": "139", "e": ",", "span": [113, 114], "status": "ok"}, {"t": "140", "e": ",", "span": [113, 114], "status": "ok"}, {"t": "141", "e": "neighboring", "span": [813, 824], "status": "ok"}, {"t": "142", "e": "", "span": null, "status": "implicit"}, {"t": "143", "e": "Tai-Kadai languages", "span": [825, 844], "status": "ok"}, {"t": "144", "e": "Tai-Kadai languages", "span": [825, 844], "status": "ok"}, {"t": "145", "e": "Tai-Kadai languages", "span": [825, 844], "status": "ok"}, {"t": "146", "e": "", "span": null, "status": "implicit"}, {"t": "147", "e": "such as", "span": [846, 853], "status": "ok"}, {"t": "148", "e": "Dai", "span": [854, 857], "status": "ok"}, {"t": "149", "e": "Dai", "span": [854, 857], "status": "ok"}, {"t": "150", "e": "", "span": null, "status": "implicit"}, {"t": "151", "e": "and", "span": [859, 862], "status": "ok"}, {"t": "152", "e": "Mon-Khmer languages", "span": [863, 882], "status": "ok"}, {"t": "153", "e": "Mon-Khmer languages", "span": [863, 882], "status": "ok"}, {"t": "154", "e": "Mon-Khmer languages", "span": [863, 882], "status": "ok"}, {"t": "155", "e": "", "span": null, "status": "implicit"}, {"t": "156", "e": "such as", "span": [884, 891], "status": "ok"}, {"t": "157", "e": "Blang", "span": [892, 897], "status": "ok"}, {"t": "158", "e": "Blang", "span": [892, 897], "status": "ok"}, {"t": "159", "e": "and", "span": [898, 901], "status": "ok"}, {"t": "160", "e": "Wa", "span": [902, 904], "status": "ok"}, {"t": "161", "e": "Wa", "span": [902, 904], "status": "ok"}, {"t": "162", "e": "", "span": null, "status": "implicit"}, {"t": "163", "e": "in", "span": [945, 947], "status": "ok"}, {"t": "164", "e": "meaning", "span": [1209, 1216], "status": "ok"}, {"t": "165", "e": "\"", "span": [582, 583], "status": "ok"}, {"t": "166", "e": "tea", "span": [716, 719], "status": "ok"}, {"t": "167", "e": "\"", "span": [720, 721], "status": "ok"}, {"t": "168", "e": "", "span": null, "status": "implicit"}, {"t": "169", "e": "la", "span": [786, 788], "status": "ok"}, {"t": "170", "e": "la", "span": [786, 788], "status": "ok"}, {"t": "171", "e": "la-type words", "span": [1195, 1208], "status": "ok"}, {"t": "172", "e": "la-type words", "span": [1195, 1208], "status": "ok"}, {"t": "173", "e": "", "span": null, "status": "implicit"}, {"t": "174", "e": "in", "span": [1223, 1225], "status": "ok"}, {"t": "175", "e": "forms", "span": [954, 959], "status": "ok"}, {"t": "176", "e": "and", "span": [960, 963], "status": "ok"}, {"t": "177", "e": "correspondences", "span": [964, 979], "status": "ok"}, {"t": "178", "e": "", "span": null, "status": "implicit"}, {"t": "179", "e": "", "span": null, "status": "implicit"}, {"t": "180", "e": "in", "span": [1223, 1225], "status": "ok"}, {"t": "181", "e": "exhibit", "span": [906, 913], "status": "ok"}, {"t": "182", "e": "exhibit", "span": [906, 913], "status": "ok"}, {"t": "183", "e": "", "span": null, "status": "implicit"}, {"t": "184", "e": "external", "span": [926, 934], "status": "ok"}, {"t": "185", "e": "borrowing", "span": [935, 944], "status": "ok"}, {"t": "186", "e": "words", "span": [1203, 1208], "status": "ok"}, {"t": "187", "e": "of", "span": [44, 46], "status": "ok"}, {"t": "188", "e": "features", "span": [914, 922], "status": "ok"}, {"t": "189", "e": ",", "span": [113, 114], "status": "ok"}, {"t": "190", "e": "rather than", "span": [981, 992], "status": "ok"}, {"t": "191", "e": "rather than", "span": [981, 992], "status": "ok"}, {"t": "192", "e": "those", "span": [1023, 1028], "status": "ok"}, {"t": "193", "e": "languages", "span": [1029, 1038], "status": "ok"}, {"t": "194", "e": "within", "span": [467, 473], "status": "ok"}, {"t": "195", "e": "", "span": null, "status": "implicit"}, {"t": "196", "e": "independent", "span": [993, 1004], "status": "ok"}, {"t": "197", "e": "innovation", "span": [1005, 1015], "status": "ok"}, {"t": "198", "e": "innovation", "span": [1005, 1015], "status": "ok"}, {"t": "199", "e": "", "span": null, "status": "待确认"}, {"t": "200", "e": "", "span": null, "status": "待确认"}, {"t": "201", "e": "", "span": null, "status": "implicit"}, {"t": "202", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "203", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "204", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "205", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "206", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "207", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "208", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "209", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "210", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "211", "e": "la", "span": [1195, 1197], "status": "ok"}, {"t": "212", "e": "la", "span": [1195, 1197], "status": "ok"}, {"t": "213", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "214", "e": "", "span": null, "status": "implicit"}, {"t": "215", "e": "and", "span": [1246, 1249], "status": "ok"}, {"t": "216", "e": "it subsequently", "span": [1098, 1113], "status": "ok"}, {"t": "217", "e": "spread", "span": [1114, 1120], "status": "ok"}, {"t": "218", "e": "further into", "span": [1121, 1133], "status": "ok"}, {"t": "219", "e": "local", "span": [1134, 1139], "status": "ok"}, {"t": "220", "e": "The Dai language borrowed la from the Burmo-Yi group, and it subsequently spread further into local Mon-Khmer languages.", "span": [1040, 1160], "status": "ok"}, {"t": "221", "e": "Mon-Khmer", "span": [863, 872], "status": "ok"}, {"t": "222", "e": "Mon-Khmer", "span": [863, 872], "status": "ok"}, {"t": "223", "e": "languages", "span": [873, 882], "status": "ok"}, {"t": "224", "e": "languages", "span": [873, 882], "status": "ok"}, {"t": "225", "e": "", "span": null, "status": "implicit"}, {"t": "226", "e": "therefore", "span": [1167, 1176], "status": "ok"}, {"t": "227", "e": "inferred", "span": [1177, 1185], "status": "ok"}, {"t": "228", "e": "", "span": null, "status": "implicit"}, {"t": "229", "e": "present-day", "span": [1226, 1237], "status": "ok"}, {"t": "230", "e": "Chinese", "span": [1238, 1245], "status": "ok"}, {"t": "231", "e": "and", "span": [1246, 1249], "status": "ok"}, {"t": "232", "e": "southwestern", "span": [1261, 1273], "status": "ok"}, {"t": "233", "e": "various", "span": [1253, 1260], "status": "ok"}, {"t": "234", "e": "minority", "span": [1274, 1282], "status": "ok"}, {"t": "235", "e": "languages", "span": [1283, 1292], "status": "ok"}, {"t": "236", "e": "in", "span": [1473, 1475], "status": "ok"}, {"t": "237", "e": "meaning", "span": [568, 575], "status": "ok"}, {"t": "238", "e": "", "span": null, "status": "implicit"}, {"t": "239", "e": "", "span": null, "status": "implicit"}, {"t": "240", "e": "tea", "span": [716, 719], "status": "ok"}, {"t": "241", "e": "", "span": null, "status": "implicit"}, {"t": "242", "e": "", "span": null, "status": "implicit"}, {"t": "243", "e": "la-type", "span": [786, 793], "status": "ok"}, {"t": "244", "e": "", "span": null, "status": "implicit"}, {"t": "245", "e": "words", "span": [794, 799], "status": "ok"}, {"t": "246", "e": "words", "span": [794, 799], "status": "ok"}, {"t": "247", "e": "", "span": null, "status": "implicit"}, {"t": "248", "e": "core", "span": [1316, 1320], "status": "ok"}, {"t": "249", "e": "origin", "span": [1321, 1327], "status": "ok"}, {"t": "250", "e": "", "span": null, "status": "implicit"}, {"t": "251", "e": "trace", "span": [1304, 1309], "status": "ok"}, {"t": "252", "e": "Burmo-Yi", "span": [1335, 1343], "status": "ok"}, {"t": "253", "e": "", "span": null, "status": "implicit"}, {"t": "254", "e": "", "span": null, "status": "implicit"}, {"t": "255", "e": "group", "span": [1344, 1349], "status": "ok"}, {"t": "256", "e": "", "span": null, "status": "implicit"}, {"t": "257", "e": "this", "span": [1409, 1413], "status": "ok"}, {"t": "258", "e": "word", "span": [1414, 1418], "status": "ok"}, {"t": "259", "e": "through", "span": [212, 219], "status": "ok"}, {"t": "260", "e": "regional", "span": [1382, 1390], "status": "ok"}, {"t": "261", "e": "language", "span": [1391, 1399], "status": "ok"}, {"t": "262", "e": "contact", "span": [1400, 1407], "status": "ok"}, {"t": "263", "e": "entering", "span": [1357, 1365], "status": "ok"}, {"t": "264", "e": "Chinese", "span": [1366, 1373], "status": "ok"}, {"t": "265", "e": "", "span": null, "status": "待确认"}, {"t": "266", "e": "", "span": null, "status": "implicit"}, {"t": "267", "e": "eventually", "span": [1419, 1429], "status": "ok"}, {"t": "268", "e": "evolved", "span": [1430, 1437], "status": "ok"}, {"t": "269", "e": "into", "span": [1438, 1442], "status": "ok"}, {"t": "270", "e": "modern", "span": [1476, 1482], "status": "ok"}, {"t": "271", "e": "Chinese", "span": [1483, 1490], "status": "ok"}, {"t": "272", "e": "widely", "span": [1447, 1453], "status": "ok"}, {"t": "273", "e": "used", "span": [1454, 1458], "status": "ok"}, {"t": "274", "e": "", "span": null, "status": "implicit"}, {"t": "275", "e": "", "span": null, "status": "implicit"}, {"t": "276", "e": "茶", "span": [1470, 1471], "status": "ok"}, {"t": "277", "e": "", "span": null, "status": "implicit"}, {"t": "278", "e": "character", "span": [94, 103], "status": "ok"}, {"t": "279", "e": "", "span": null, "status": "implicit"}], "partial": false, "chunks": {"total": 10, "failed": 0, "diag": [{"ok": true, "attempts": 1, "reason": null, "ms": 1657, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 6083, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 819, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 1913, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 1966, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 1747, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 2010, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 5612, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 1608, "cached": false}, {"ok": true, "attempts": 1, "reason": null, "ms": 2294, "cached": false}]}};
const firstTok = fixture.tokens.find(t => t.w === '文献');
const firstLink = fixture.links.find(l => String(l.t) === String(firstTok.i) && l.e);
const secondTok = fixture.tokens.find(t => t.w === '先秦');
const secondLink = fixture.links.find(l => String(l.t) === String(secondTok.i) && l.e);
assert.ok(firstLink?.e, 'fixture must include 文献 English from real /v1/align');
assert.ok(secondLink?.e, 'fixture must include 先秦 English from real /v1/align');

function textOf(n){
  if(!n) return '';
  if(n.children && n.children.length) return n.children.map(textOf).join('');
  return n.textContent||'';
}

function makeClassList(node) {
  return {
    add(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach(c => set.add(c));
      node.className = [...set].join(' ');
    },
    remove(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach(c => set.delete(c));
      node.className = [...set].join(' ');
    },
    contains(c) {
      return String(node.className || '').split(/\s+/).filter(Boolean).includes(c);
    },
    toggle(c, force) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      const has = set.has(c);
      const shouldHave = force !== undefined ? Boolean(force) : !has;
      if (shouldHave) set.add(c); else set.delete(c);
      node.className = [...set].join(' ');
      return shouldHave;
    }
  };
}

function node(tag='div'){
  const n = {
    tag, tagName: String(tag).toUpperCase(), children:[], dataset:{}, handlers:{}, className:'', textContent:'',
    append(...items){
      for(const it of items){
        if(it==null) continue;
        if(typeof it==='string'||typeof it==='number'){
          this.children.push({tag:'#text', textContent:String(it), children:[]});
        } else this.children.push(it);
      }
    },
    replaceChildren(...items){ this.children=[]; this.textContent=''; this.append(...items); },
    setAttribute(){},
    addEventListener(type,fn){ (this.handlers[type]||=[]).push(fn); },
    querySelector(sel){
      if(sel==='.card-expanded-area'||sel==='.expanded-area'){
        const walk=(x)=>{for(const c of x.children||[]){if(String(c.className||'').split(/\s+/).includes('card-expanded-area')||String(c.className||'').split(/\s+/).includes('expanded-area'))return c;const h=walk(c);if(h)return h;}return null;};
        return walk(this);
      }
      if(sel==='.sentence-en') return this.children.find(c=>c.className==='sentence-en')||null;
      if(sel==='.sentence-en-hit') return this.children.find(c=>c.className==='sentence-en-hit')||null;
      if(sel==='.local-align-label') return this.children.find(c=>c.className==='local-align-label')||null;
      if(sel==='.align-note') return this.children.find(c=>c.className==='align-note')||null;
      return null;
    },
    querySelectorAll(sel){
      const out=[];
      const walk=(parent)=>{for(const c of parent.children||[]){if(sel.startsWith('.')&&String(c.className||'').split(/\s+/).includes(sel.slice(1)))out.push(c);walk(c);}};
      walk(this);
      return out;
    }
  };
  n.classList = makeClassList(n);
  return n;
}

function loadPanel(){
  const elements=new Map();
  const listeners={};
  const ctx=vm.createContext({
    location:{search:'?tabId=1'}, URLSearchParams,
    document:{
      querySelector(selector){ if(!elements.has(selector)) elements.set(selector, node()); return elements.get(selector); },
      querySelectorAll(){ return []; },
      createElement:node,
      createTextNode(text){ return {tag:'#text', textContent:String(text), children:[]}; },
    },
    chrome:{
      runtime:{
        getURL:(p)=>'chrome-extension://test/'+p,
        sendMessage:async()=>({ok:true,data:{text:'Answer'}}),
        onMessage:{ addListener(fn){ listeners.message = fn; } }
      },
      tabs:{ query:async()=>[{id:1,url:'https://zh.wikipedia.org/wiki/茶',status:'complete'}], onActivated:{addListener(){}}, onUpdated:{addListener(){}} },
      storage:{ local:{get:async()=>({})}, onChanged:{addListener(){}} }
    },
    fetch:async()=>({ok:true, json:async()=>({})}),
    CSS:{ escape:s=>String(s) },
    console, setTimeout, clearTimeout, setImmediate
  });
  ctx._listeners = listeners;
  const source=fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
  vm.runInContext(source, ctx);
  return { ctx, elements };
}

function render(ctx, item){
  if(ctx._listeners?.message){
    ctx._listeners.message({ type:'PANEL_WORD', tabId:1, item });
  } else {
    vm.runInContext(`active=${JSON.stringify(item)};queue=[active];renderCards()`, ctx);
  }
}

function cardOf(elements){
  const list = elements.get('#display-word-list');
  return list?.querySelector?.('.card-expanded-area') || list?.querySelector?.('.expanded-area') || elements.get('.card-expanded-area') || null;
}

function sentenceInfo(card){
  const sent=card.children.find(c=>c.className==='sentence-en');
  if(!sent) return { sent:null, hit:null, note:null, texts:card.children.map(c=>textOf(c)), classes:card.children.map(c=>c.className) };
  const hit=sent.children.find(c=>c.className==='sentence-en-hit');
  const note=card.children.find(c=>c.className==='align-note');
  return { sent: textOf(sent), hit: hit?textOf(hit):null, note: note?textOf(note):null, texts:card.children.map(c=>textOf(c)), classes:card.children.map(c=>c.className) };
}

{
  const { ctx, elements } = loadPanel();
  render(ctx, {
    word:'文献', tokenId:String(firstTok.i), paragraphId:'p1',
    sentenceZh: fixture.paragraph, sentenceEn:'还没好',
    lexicon:{ pinyin:'wén xiàn', gloss:'literature' },
  });
  let card=cardOf(elements);
  assert.ok(card.children.some(c=>textOf(c)==='还没好'), 'first paint keeps 还没好');

  render(ctx, {
    word:'文献', tokenId:String(firstTok.i), paragraphId:'p1',
    sentenceZh: fixture.paragraph, sentenceEn: fixture.translation,
    lexicon:{ pinyin:'wén xiàn', gloss:'literature' },
    highlightEn: firstLink.e, highlightSpan: firstLink.span,
    local:false, localAlignLabel:'',
  });
  card=cardOf(elements);
  const info=sentenceInfo(card);
  assert.ok(info.sent, 'AI align must render .sentence-en');
  assert.equal(info.sent, fixture.translation);
  assert.equal(info.hit, firstLink.e);
  assert.ok(!info.texts.includes('还没好'), '还没好 must clear after align');
  console.log('PASS first click→align: sentence-en + hit', info.hit);
}

{
  const { ctx, elements } = loadPanel();
  render(ctx, {
    word:'先秦', tokenId:String(secondTok.i), paragraphId:'p1',
    sentenceZh: fixture.paragraph, sentenceEn: fixture.translation,
    lexicon:{ pinyin:'xiān qín', gloss:'pre-Qin' },
    highlightEn: secondLink.e, highlightSpan: secondLink.span,
  });
  const info=sentenceInfo(cardOf(elements));
  assert.ok(info.sent, 'second click in same paragraph still shows sentence-en');
  assert.equal(info.hit, secondLink.e);
  console.log('PASS second click linked: sentence-en + hit', info.hit);
}

{
  // Unlinked word in an aligned paragraph: still show EN, no fake highlight.
  const unTok = longFixture.tokens.find(t => {
    if(!/[\u4e00-\u9fff]/.test(t.w)) return false;
    return !longFixture.links.some(l => String(l.t)===String(t.i) && l.e);
  });
  assert.ok(unTok, 'long fixture must include an unlinked Han token');
  const { ctx, elements } = loadPanel();
  render(ctx, {
    word: unTok.w, tokenId:String(unTok.i), paragraphId:'p1',
    sentenceZh: longFixture.paragraph, sentenceEn: longFixture.translation,
    lexicon:{ pinyin:'', gloss:'x' },
    highlightEn:'', highlightSpan:null,
    partial: Boolean(longFixture.partial),
    alignNote: longFixture.partial ? '部分未译' : '',
    local:false, localAlignLabel:'',
  });
  const card=cardOf(elements);
  const info=sentenceInfo(card);
  assert.ok(info.sent, 'unlinked word in aligned paragraph must still show sentence-en');
  assert.equal(info.sent, longFixture.translation);
  assert.equal(info.hit, null, 'unlinked word must not invent a highlight');
  assert.equal(card.querySelector('.local-align-label'), null, 'unlinked must not show 本地对齐（参考）');
  // Sentence must appear before offline-examples when that section exists (p0.5).
  const classes=info.classes.filter(Boolean);
  const si=classes.indexOf('sentence-en');
  const oi=classes.indexOf('offline-examples');
  if(oi>=0) assert.ok(si>=0 && si<oi, 'sentence-en must render above offline-examples: '+classes.join(','));
  if(longFixture.partial) assert.equal(info.note, '部分未译');
  console.log('PASS unlinked second click: sentence-en without highlight', unTok.w);
}

{
  const bg=fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  assert.match(bg, /function wordHighlight\(p,tokenId/);
  assert.match(bg, /function wordAlignNote\(p,tokenId\)/);

  assert.match(bg, /wordHighlight\(p,clickTok\.i,entry,clickTok\.w\)/);
  const start=bg.indexOf('function wordHighlight(p,tokenId');
  let i=bg.indexOf('{', start), depth=0, end=-1;

  for(; i<bg.length; i++){ if(bg[i]==='{') depth++; else if(bg[i]==='}'){ depth--; if(depth===0){ end=i+1; break; } } }
  // wordHighlight now depends on helpers; without entry it returns the raw link (gate skipped).
  const wordHighlight=vm.runInNewContext('('+bg.slice(start,end)+')');
  const hl=wordHighlight({ links: fixture.links }, firstTok.i);
  assert.equal(hl.highlightEn, firstLink.e);
  // wordAlignNote
  const a0=bg.indexOf('function wordAlignNote(p,tokenId){');
  i=a0+('function wordAlignNote(p,tokenId)').length; depth=0; end=-1;
  for(; i<bg.length; i++){ if(bg[i]==='{') depth++; else if(bg[i]==='}'){ depth--; if(depth===0){ end=i+1; break; } } }
  const wordAlignNote=vm.runInNewContext('('+bg.slice(a0,end)+')');
  const unTok = longFixture.tokens.find(t => !longFixture.links.some(l => String(l.t)===String(t.i) && l.e) && /[\u4e00-\u9fff]/.test(t.w));
  assert.equal(wordAlignNote({ status:'ok', alignmentReady:true, partial:true, links: longFixture.links }, unTok.i), '部分未译');
  assert.equal(wordAlignNote({ status:'ok', alignmentReady:true, partial:false, links: fixture.links }, firstTok.i), '');
  console.log('PASS wordHighlight + wordAlignNote');
}

console.log('PASS align-click-card-test');
