/**
 * Upload.gs
 * Proses upload & import file Excel (DH17S) menjadi MASTER_PART.
 *
 * CATATAN SETUP: fitur ini butuh "Drive API" Advanced Google Service
 * diaktifkan (Extensions > Apps Script > Services > + > Drive API).
 * Ini dipakai untuk convert file .xlsx yang diupload menjadi Google Sheet
 * sementara, supaya isinya bisa dibaca oleh SpreadsheetApp.
 */

/**
 * STEP 1: Terima file (base64) dari client, convert ke Google Sheet,
 * scan semua worksheet, deteksi sheet MASTER, bersihkan data,
 * simpan sementara ke sheet TEMP_IMPORT, dan kembalikan ringkasan (preview) ke client.
 *
 * payload: { base64Data, fileName, user }
 */
function uploadPreview(payload) {
  var tempDriveFile = null;
  var convertedFile = null;
  try {
    if (!payload || !payload.base64Data) return errorResponse_('File tidak valid.');

    // 1. Simpan file mentah ke Drive (folder Temp_Upload)
    var contentType = payload.base64Data.substring(payload.base64Data.indexOf(':') + 1, payload.base64Data.indexOf(';'));
    var bytes = Utilities.base64Decode(payload.base64Data.split(',')[1]);
    var blob = Utilities.newBlob(bytes, contentType, payload.fileName || 'upload.xlsx');

    var tempFolder = getOrCreateFolder_('Temp_Upload_DH17S');
    tempDriveFile = tempFolder.createFile(blob);

    // 2. Convert xlsx -> Google Sheets pakai Drive API (Advanced Service)
    var resource = {
      title: 'TEMP_CONVERT_' + new Date().getTime(),
      mimeType: MimeType.GOOGLE_SHEETS,
      parents: [{ id: tempFolder.getId() }]
    };
    convertedFile = Drive.Files.copy(resource, tempDriveFile.getId(), { convert: true });

    var tempSs = SpreadsheetApp.openById(convertedFile.id);
    var allSheets = tempSs.getSheets();

    // 3. Scan semua sheet, cari yang headernya cocok dengan MASTER_REQUIRED_HEADERS
    var masterSheetData = null;
    var bestAttempt = null; // simpan info sheet dengan kecocokan terbanyak, untuk pesan error yang membantu

    for (var i = 0; i < allSheets.length; i++) {
      var sh = allSheets[i];
      if (sh.getLastRow() < 2) continue;

      var headerRowIndex = findHeaderRow_(sh);
      if (headerRowIndex === -1) continue;

      var lastCol = sh.getLastColumn();
      var headerRow = sh.getRange(headerRowIndex, 1, 1, lastCol).getValues()[0].map(cleanString_);
      var map = buildHeaderIndexMap_(headerRow);
      var missing = MASTER_REQUIRED_HEADERS.filter(function (h) { return map[h] === -1; });

      if (!bestAttempt || missing.length < bestAttempt.missing.length) {
        bestAttempt = { sheetName: sh.getName(), headerRow: headerRow, missing: missing };
      }

      if (missing.length === 0) {
        var lastRow = sh.getLastRow();
        var dataRows = lastRow > headerRowIndex ? sh.getRange(headerRowIndex + 1, 1, lastRow - headerRowIndex, lastCol).getValues() : [];
        masterSheetData = { headers: headerRow, rows: dataRows };
        break; // ambil sheet pertama yang cocok
      }
    }

    // 4. Bersihkan file temp di Drive (sudah tidak perlu lagi)
    DriveApp.getFileById(convertedFile.id).setTrashed(true);
    DriveApp.getFileById(tempDriveFile.getId()).setTrashed(true);

    if (!masterSheetData) {
      if (bestAttempt) {
        return errorResponse_(
          'Tidak ditemukan sheet dengan header DH17S yang lengkap. ' +
          'Sheet paling mendekati: "' + bestAttempt.sheetName + '". ' +
          'Kolom yang TIDAK ditemukan: ' + bestAttempt.missing.join(', ') + '. ' +
          'Header yang terbaca dari file: ' + bestAttempt.headerRow.filter(function (h) { return h; }).join(', ')
        );
      }
      return errorResponse_('Tidak ditemukan sheet dengan header DH17S yang sesuai (District Code, Stock Code, Part No, Description, Warehouse ID, Available, Stock On Hand, Primary Bin Location, Last Receipt, Last Issued).');
    }

    // 5. Bersihkan data: trim, remove empty rows, remove duplicate (by Part No + Bin Name)
    var cleanResult = cleanMasterData_(masterSheetData.headers, masterSheetData.rows);

    // 6. Simpan ke TEMP_IMPORT untuk langkah konfirmasi berikutnya
    createSheetIfNotExists_(SpreadsheetApp.getActiveSpreadsheet(), CONFIG.SHEETS.TEMP_IMPORT, MASTER_ALL_HEADERS);
    replaceSheetData_(CONFIG.SHEETS.TEMP_IMPORT, MASTER_ALL_HEADERS, cleanResult.mappedRows);

    logAudit_(payload.user, 'Upload Preview', 'File: ' + (payload.fileName || '') + ' | Rows: ' + cleanResult.mappedRows.length);

    return successResponse_({
      fileName: payload.fileName,
      totalRows: masterSheetData.rows.length,
      duplicates: cleanResult.duplicateCount,
      blankPart: cleanResult.blankPartCount,
      blankBin: cleanResult.blankBinCount,
      readyToImport: cleanResult.mappedRows.length
    });

  } catch (e) {
    // Bersihkan file temp jika terjadi error di tengah jalan
    try { if (convertedFile) DriveApp.getFileById(convertedFile.id).setTrashed(true); } catch (e2) {}
    try { if (tempDriveFile) DriveApp.getFileById(tempDriveFile.getId()).setTrashed(true); } catch (e3) {}
    return errorResponse_('Gagal memproses file: ' + e.message);
  }
}

/**
 * STEP 2: Konfirmasi import. Pindahkan data dari TEMP_IMPORT ke MASTER_PART (replace total),
 * catat ke UPLOAD_HISTORY, rebuild cache pencarian.
 */
function confirmImport(payload) {
  try {
    var tempSheet = getSheet_(CONFIG.SHEETS.TEMP_IMPORT);
    var lastRow = tempSheet.getLastRow();
    var lastCol = tempSheet.getLastColumn();
    if (lastRow < 2) return errorResponse_('Tidak ada data untuk diimport. Silakan upload ulang.');

    var headers = tempSheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var rows = tempSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

    replaceSheetData_(CONFIG.SHEETS.MASTER_PART, headers, rows);

    // Format tampilan kolom Unit Price (angka murni, cuma soal tampilan - nilai
    // tersimpannya sudah aman sebagai NUMBER sejak cleanMasterData_, lihat catatan di sana).
    var unitPriceColIdx = headers.indexOf('Unit Price');
    if (unitPriceColIdx !== -1 && rows.length > 0) {
      getSheet_(CONFIG.SHEETS.MASTER_PART).getRange(2, unitPriceColIdx + 1, rows.length, 1).setNumberFormat('#,##0.00');
    }

    appendRowObject_(CONFIG.SHEETS.UPLOAD_HISTORY, {
      'Upload Date': formatDate_(new Date()) + ' ' + formatTime_(new Date()),
      'Uploaded By': payload.user || 'unknown',
      'File Name': payload.fileName || '',
      'Total Items': rows.length,
      'Import Status': 'Success'
    });

    // Bersihkan temp
    tempSheet.clear();
    tempSheet.getRange(1, 1, 1, MASTER_ALL_HEADERS.length).setValues([MASTER_ALL_HEADERS]);

    // Rebuild cache pencarian supaya langsung sinkron
    rebuildMasterCache_();

    logAudit_(payload.user, 'Upload Master', 'File: ' + (payload.fileName || '') + ' | Total: ' + rows.length + ' item');

    return successResponse_({ totalImported: rows.length });
  } catch (e) {
    return errorResponse_('Gagal import: ' + e.message);
  }
}

/**
 * Bangun peta: nama kolom baku (canonical) -> index kolom di headerRow sumber (atau -1 jika tidak ada).
 * Menggunakan HEADER_ALIASES supaya toleran terhadap variasi nama kolom.
 */
function buildHeaderIndexMap_(headerRow) {
  var normalizedRow = headerRow.map(normalizeHeader_);
  var map = {};
  MASTER_ALL_HEADERS.forEach(function (canonical) {
    var aliases = (HEADER_ALIASES[canonical] || [canonical]).map(normalizeHeader_);
    var foundIdx = -1;
    for (var i = 0; i < normalizedRow.length; i++) {
      if (aliases.indexOf(normalizedRow[i]) !== -1) { foundIdx = i; break; }
    }
    map[canonical] = foundIdx;
  });
  return map;
}

/**
 * Cari baris header di dalam sheet (kadang header tidak selalu di baris 1).
 * Scan 10 baris pertama, cari baris yang punya minimal 5 kecocokan dengan MASTER_REQUIRED_HEADERS
 * (pakai alias, bukan teks persis).
 */
function findHeaderRow_(sheet) {
  var maxScan = Math.min(10, sheet.getLastRow());
  var lastCol = sheet.getLastColumn();
  for (var r = 1; r <= maxScan; r++) {
    var rowVals = sheet.getRange(r, 1, 1, lastCol).getValues()[0].map(cleanString_);
    var map = buildHeaderIndexMap_(rowVals);
    var matchCount = MASTER_REQUIRED_HEADERS.filter(function (h) { return map[h] !== -1; }).length;
    if (matchCount >= 5) return r;
  }
  return -1;
}

/**
 * Cek apakah array header mengandung SEMUA header wajib DH17S (pakai alias)
 */
function isMasterHeader_(headerRow) {
  var map = buildHeaderIndexMap_(headerRow);
  return MASTER_REQUIRED_HEADERS.every(function (h) { return map[h] !== -1; });
}

/**
 * Bersihkan data mentah: trim spasi, hapus baris kosong, hapus duplikat (Part No + Bin Name),
 * lalu petakan ke urutan kolom MASTER_ALL_HEADERS (kolom yang tidak ada di source akan kosong).
 */
/**
 * Kolom Master Data yang HARUS disimpan sebagai NUMBER murni (bukan teks). Sebelumnya
 * SEMUA kolom (termasuk ini) dipaksa jadi teks lewat cleanString_() -> String(val).
 * Untuk angka desimal (misal Unit Price "103,268.09"), ini berisiko: begitu ditulis
 * sebagai TEKS ke sel baru, Google Sheets bisa "membaca ulang" teks itu jadi angka
 * sendiri, dan proses baca-ulang ini dipengaruhi LOCALE spreadsheet - bisa salah tafsir
 * pemisah ribuan/desimal dan menghasilkan angka yang meleset SANGAT JAUH (contoh nyata:
 * "103.268,09" jadi terbaca "103.268.094.286,00" - lebih dari sejuta kali lipat!).
 * Dengan menyimpan sebagai NUMBER asli (bukan teks) sejak awal, Sheets tidak perlu
 * "menebak" formatnya lagi - locale cuma memengaruhi TAMPILAN, bukan nilai tersimpan.
 */
/**
 * PERBAIKAN BUG "BIN HILANG SAAT UPLOAD": sebelumnya dedupeKey cuma "PartNo||Bin",
 * TIDAK menyertakan Warehouse ID. Kalau 1 Part No ada di lebih dari 1 warehouse dan
 * kebetulan Bin-nya sama (termasuk sama-sama KOSONG - kasus paling sering kejadian),
 * baris ke-2/dst dianggap "duplikat" dan DIBUANG padahal itu data valid untuk warehouse
 * lain. Sekarang Warehouse ID ikut jadi bagian key, supaya part yang sama di warehouse
 * berbeda TIDAK saling menganggap satu sama lain sebagai duplikat.
 */
var MASTER_NUMERIC_FIELDS = ['Available', 'Stock On Hand', 'Unit Price', 'ROP', 'Reorder Qty', 'Safety Stock'];
var MASTER_DATE_FIELDS = ['Last Receipt', 'Last Issued', 'Activation Date'];

function cleanMasterData_(sourceHeaders, rows) {
  var seen = {};
  var duplicateCount = 0;
  var blankPartCount = 0;
  var blankBinCount = 0;
  var mappedRows = [];

  var idxMap = buildHeaderIndexMap_(sourceHeaders);

  rows.forEach(function (row) {
    var partNo = idxMap['Part No'] !== -1 ? cleanString_(row[idxMap['Part No']]) : '';
    var warehouseId = idxMap['Warehouse ID'] !== -1 ? cleanString_(row[idxMap['Warehouse ID']]) : '';

    // Fallback: kalau file tidak punya kolom "Bin Name" terpisah, pakai "Primary Bin Location"
    var binName = '';
    if (idxMap['Bin Name'] !== -1) {
      binName = cleanString_(row[idxMap['Bin Name']]);
    } else if (idxMap['Primary Bin Location'] !== -1) {
      binName = cleanString_(row[idxMap['Primary Bin Location']]);
    }

    // Skip baris yang benar-benar kosong semua
    var isEmptyRow = row.every(function (c) { return cleanString_(c) === ''; });
    if (isEmptyRow) return;

    if (!partNo) blankPartCount++;
    if (!binName) blankBinCount++;

    // PERBAIKAN: dedupeKey SEKARANG menyertakan Warehouse ID, bukan cuma Part No + Bin.
    // Part No yang sama di warehouse BERBEDA tidak akan lagi saling dianggap duplikat,
    // walaupun kebetulan Bin-nya sama (termasuk sama-sama kosong).
    var dedupeKey = partNo + '||' + warehouseId + '||' + binName;
    if (partNo && seen[dedupeKey]) {
      duplicateCount++;
      return; // skip duplikat SUNGGUHAN (Part No + Warehouse + Bin semuanya sama persis)
    }
    if (partNo) seen[dedupeKey] = true;

    var mappedRow = MASTER_ALL_HEADERS.map(function (h) {
      if (h === 'Bin Name') return binName;
      if (idxMap[h] === -1) return '';
      var raw = row[idxMap[h]];
      if (MASTER_NUMERIC_FIELDS.indexOf(h) !== -1) return toNumber_(raw);
      if (MASTER_DATE_FIELDS.indexOf(h) !== -1) return formatMasterDateShort_(raw);
      return cleanString_(raw);
    });
    mappedRows.push(mappedRow);
  });

  return {
    mappedRows: mappedRows,
    duplicateCount: duplicateCount,
    blankPartCount: blankPartCount,
    blankBinCount: blankBinCount
  };
}