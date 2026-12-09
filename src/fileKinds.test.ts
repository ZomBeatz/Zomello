import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { colIndex, colName, decodeText, guessDelimiter, kindOf, looksLikeText, numLook, parseCsv, parseXml, readDocx, readOdt, readOds, readPptx, readXlsx, resolvePath, textOf, unzipParts, zipEntries } from "./fileKinds";

const zip = (parts: Record<string, string>) => unzipParts(zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)]))));

describe("file kinds", () => {
  it("knows files by their names", () => {
    expect([kindOf("a.PDF"), kindOf("notes.md"), kindOf("x.docx"), kindOf("clip.mov"), kindOf("Dockerfile"), kindOf("blob", "image/png"), kindOf("thing.bin")]).toEqual([
      "pdf",
      "markdown",
      "docx",
      "video",
      "text",
      "image",
      "other",
    ]);
  });

  it("tells text from binary and reads old encodings", () => {
    expect(looksLikeText(strToU8("héllo\nworld"))).toBe(true);
    expect(looksLikeText(new Uint8Array([0x50, 0x4b, 0, 4, 1, 2]))).toBe(false);
    // Cut in the middle of "é" (two bytes): still text.
    expect(looksLikeText(strToU8("abcé").subarray(0, 4))).toBe(true);
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe("café");
  });

  it("reads CSV with quotes, and guesses the separator", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\r\n1,2').rows).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["1", "2"]]);
    expect(guessDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(guessDelimiter("a\tb\n")).toBe("\t");
    expect(parseCsv("1\n2\n3\n", ",", 2)).toEqual({ rows: [["1"], ["2"]], more: true });
  });

  it("reads XML without running anything", () => {
    const x = parseXml('<?xml version="1.0"?><a:r x="1 &amp; 2"><!-- no --><b>Tom &amp; &#233;<![CDATA[<raw>]]></b><c/></a:r>');
    const r = x.kids[0] as ReturnType<typeof parseXml>;
    expect([r.local, r.attrs.x, textOf(r)]).toEqual(["r", "1 & 2", "Tom & é<raw>"]);
    expect(textOf(parseXml("<a>&xxe;</a>"))).toBe("&xxe;");
  });

  it("works out paths and columns", () => {
    expect(resolvePath("ppt/slides/", "../media/a.png")).toBe("ppt/media/a.png");
    expect(resolvePath("word/", "/word/media/b.png")).toBe("word/media/b.png");
    expect([colIndex("A"), colIndex("Z"), colIndex("AA"), colName(0), colName(27)]).toEqual([0, 25, 26, "A", "AB"]);
    expect([numLook(14), numLook(164, "dd/mm/yyyy"), numLook(165, "h:mm AM/PM"), numLook(166, '0.0"m"'), numLook(10), numLook(167, "[Red]#,##0")]).toEqual([
      "date",
      "date",
      "time",
      "number",
      "percent",
      "number",
    ]);
  });

  it("reads a Word document: headings, formatting, lists, tables, links and pictures", () => {
    const W = 'xmlns:w="w" xmlns:r="r"';
    const files = zip({
      "word/document.xml": `<w:document ${W}><w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Plan</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Bold </w:t></w:r><w:r><w:rPr><w:i w:val="0"/></w:rPr><w:t>plain</w:t></w:r><w:del><w:r><w:t>gone</w:t></w:r></w:del></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/></w:numPr></w:pPr><w:r><w:t>item</w:t></w:r></w:p>
        <w:p><w:hyperlink r:id="rId2"><w:r><w:t>site</w:t></w:r></w:hyperlink><w:hyperlink r:id="rId3"><w:r><w:t>bad</w:t></w:r></w:hyperlink></w:p>
        <w:tbl><w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        <w:p><w:r><w:drawing><a:blip xmlns:a="a" r:embed="rId4"/></w:drawing></w:r></w:p>
      </w:body></w:document>`,
      "word/styles.xml": `<w:styles ${W}><w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
      "word/_rels/document.xml.rels": `<Relationships><Relationship Id="rId2" Target="https://example.com" TargetMode="External"/><Relationship Id="rId3" Target="javascript:alert(1)" TargetMode="External"/><Relationship Id="rId4" Target="media/image1.png"/></Relationships>`,
      "word/media/image1.png": "png",
    });
    const b = readDocx(files);
    expect(b[0]).toEqual({ t: "p", style: "h1", runs: [{ text: "Plan" }] });
    expect(b[1]).toMatchObject({ runs: [{ text: "Bold ", b: true }, { text: "plain" }] });
    expect(b[1].t === "p" && b[1].runs[1].i).toBeUndefined();
    expect(b[2]).toMatchObject({ list: true, level: 1 });
    expect(b[3]).toMatchObject({ runs: [{ text: "site", href: "https://example.com" }, { text: "bad" }] });
    expect(b[3].t === "p" && b[3].runs[1].href).toBeUndefined();
    expect(b[4]).toMatchObject({ t: "table", rows: [[[{ runs: [{ text: "A1" }] }], [{ runs: [{ text: "B1" }] }]]] });
    expect(b[5]).toMatchObject({ runs: [{ img: "word/media/image1.png" }] });
  });

  it("reads a workbook: shared text, numbers, dates and sheets", () => {
    const files = zip({
      "xl/workbook.xml": `<workbook xmlns:r="r"><sheets><sheet name="Money" r:id="rId1"/><sheet name="Empty" r:id="rId2"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
      "xl/sharedStrings.xml": `<sst><si><t>Item</t></si><si><r><t>Co</t></r><r><t>st</t></r><rPh><t>x</t></rPh></si></sst>`,
      "xl/styles.xml": `<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
        <row r="3"><c r="A3" t="inlineStr"><is><t>Paint</t></is></c><c r="B3"><v>0.30000000000000004</v></c><c r="C3" s="1"><v>45000</v></c><c r="D3" s="2"><v>0.25</v></c><c r="E3" t="b"><v>1</v></c></row>
      </sheetData></worksheet>`,
      "xl/worksheets/sheet2.xml": `<worksheet><sheetData/></worksheet>`,
    });
    const [money, empty] = readXlsx(files);
    expect(money.name).toBe("Money");
    expect(money.rows[0]).toEqual(["Item", "Cost", "", "", ""]);
    expect(money.rows[1].every((c) => c === "")).toBe(true);
    expect(money.rows[2].slice(0, 2)).toEqual(["Paint", "0.3"]);
    expect(money.rows[2][2]).toMatch(/2023/);
    expect(money.rows[2].slice(3)).toEqual(["25%", "TRUE"]);
    expect(empty.rows).toEqual([]);
    expect(readXlsx(files, 1)[0]).toMatchObject({ rows: [["Item", "Cost"]], more: true });
  });

  it("reads slides, in order, with their titles", () => {
    const files = zip({
      "ppt/presentation.xml": `<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId r:id="rId3"/><p:sldId r:id="rId2"/></p:sldIdLst></p:presentation>`,
      "ppt/_rels/presentation.xml.rels": `<Relationships><Relationship Id="rId2" Target="slides/slide1.xml"/><Relationship Id="rId3" Target="slides/slide2.xml"/></Relationships>`,
      "ppt/slides/slide1.xml": `<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
      "ppt/slides/slide2.xml": `<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>First</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:p><a:pPr lvl="1"/><a:r><a:t>Point</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:blipFill><a:blip r:embed="rId9"/></p:blipFill></p:pic></p:spTree></p:cSld></p:sld>`,
      "ppt/slides/_rels/slide2.xml.rels": `<Relationships><Relationship Id="rId9" Target="../media/image1.png"/></Relationships>`,
      "ppt/media/image1.png": "png",
    });
    expect(readPptx(files)).toEqual([
      { title: "First", lines: [{ text: "Point", level: 1 }], images: ["ppt/media/image1.png"] },
      { title: "Second", lines: [], images: [] },
    ]);
  });

  it("reads OpenDocument text and spreadsheets", () => {
    const odt = zip({
      "content.xml": `<office:document-content xmlns:office="o" xmlns:text="t" xmlns:table="tb"><office:body><office:text>
        <text:h text:outline-level="2">Title</text:h><text:p>a<text:s text:c="2"/>b<text:a xlink:href="https://x.org">link</text:a></text:p>
        <text:list><text:list-item><text:p>one</text:p></text:list-item></text:list></office:text></office:body></office:document-content>`,
    });
    const b = readOdt(odt);
    expect(b[0]).toMatchObject({ style: "h2", runs: [{ text: "Title" }] });
    expect(b[1].t === "p" && b[1].runs.map((r) => r.text).join("")).toBe("a  blink");
    expect(b[1].t === "p" && b[1].runs.at(-1)?.href).toBe("https://x.org");
    expect(b[2]).toMatchObject({ list: true, level: 0 });
    const ods = zip({
      "content.xml": `<o:document-content xmlns:o="o"><o:body><o:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell><text:p>x</text:p></table:table-cell><table:table-cell table:number-columns-repeated="3"/><table:table-cell><text:p>y</text:p></table:table-cell><table:table-cell table:number-columns-repeated="16000"/></table:table-row><table:table-row table:number-rows-repeated="1048575"><table:table-cell table:number-columns-repeated="16384"/></table:table-row></table:table></o:spreadsheet></o:body></o:document-content>`,
    });
    expect(readOds(ods)).toEqual([{ name: "S", rows: [["x", "", "", "", "y"]], more: false }]);
  });

  it("lists what's in a zip without unpacking it", () => {
    const z = zipSync({ "a.txt": strToU8("hello"), "b/c.txt": strToU8("hi") });
    expect(zipEntries(z)).toEqual([
      { name: "a.txt", size: 5 },
      { name: "b/c.txt", size: 2 },
    ]);
  });
});
