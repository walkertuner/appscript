// Temporary export function — dumps all sheets as JSON to the script log
// Run via clasp run exportAllSheets
function exportAllSheets() {
  const sheetId = PropertiesService.getScriptProperties().getProperty("SHEET_ID");
  const ss = SpreadsheetApp.openById(sheetId);
  const result = {};

  ss.getSheets().forEach(sheet => {
    const name = sheet.getName();
    const values = sheet.getDataRange().getValues();
    if (values.length < 2) return;

    const [headers, ...rows] = values;
    result[name] = rows
      .filter(row => row.some(cell => cell !== '' && cell !== null && cell !== undefined))
      .map(row => {
        const obj = {};
        headers.forEach((key, i) => {
          let val = row[i];
          if (val instanceof Date) {
            val = val.toISOString();
          }
          obj[key] = val;
        });
        return obj;
      });
  });

  return result;
}
