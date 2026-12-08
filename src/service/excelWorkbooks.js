// .xlsx downloads (exceljs). sheets: [{ name, title?, columns: [{ header, key,
// width, format? }], rows }]. A title row (report name + range) sits above the
// header row; the header is bold, frozen and filtered.
const ExcelJS = require("exceljs");

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function workbook(sheets) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "K Delivery Tracker";
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    let headerRow = 1;
    if (s.title) {
      ws.addRow([s.title]).font = { bold: true, size: 13 };
      ws.addRow([]);
      headerRow = 3;
    }
    ws.addRow(s.columns.map((c) => c.header)).font = { bold: true };
    ws.getRow(headerRow).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE3EEEA" } };
    for (const r of s.rows) ws.addRow(s.columns.map((c) => (r[c.key] === undefined ? null : r[c.key])));
    s.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = c.width || 16;
      if (c.format) col.numFmt = c.format;
    });
    ws.views = [{ state: "frozen", ySplit: headerRow }];
    if (s.rows.length) ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: s.columns.length } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Sends the workbook as a download.
async function send(res, filename, sheets) {
  const buf = await workbook(sheets);
  res.setHeader("Content-Type", XLSX);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Content-Length", buf.length);
  res.end(buf);
}

module.exports = { send };
