/**
 * Database.gs
 * Definisi skema sheet + fungsi setup database + akses generic.
 *
 * PENTING: Script ini adalah CONTAINER-BOUND SCRIPT.
 * Artinya harus dibuat lewat Extensions > Apps Script dari DALAM
 * sebuah Google Spreadsheet. Spreadsheet itulah yang jadi database-nya.
 */

var CONFIG = {
  SHEETS: {
    MASTER_PART: 'MASTER_PART',
    STOCKTAKE: 'STOCKTAKE_TRANSACTION',
    VERIFICATION: 'VERIFICATION',
    AUDIT_LOG: 'AUDIT_LOG',
    UPLOAD_HISTORY: 'UPLOAD_HISTORY',
    SETTING: 'SETTING',
    TEMP_IMPORT: 'TEMP_IMPORT',
    USERS: 'USERS',
    UNREGISTERED: 'UNREGISTERED_PART',
    RANDOM_ASSIGNMENT: 'RANDOM_ASSIGNMENT',
    ADMIN_USERS: 'ADMIN_USERS'
  },
  DEFAULT_ADMIN_PASSWORD: 'admin123',
  CACHE_CHUNK_SIZE: 100,        // baris per chunk cache (dikecilkan biar aman < limit 100KB/key)
  CACHE_EXPIRY_SECONDS: 21600   // 6 jam
};

// Header MASTER_PART: kolom wajib (dipakai deteksi sheet saat upload) + kolom tambahan (untuk modal "MORE")
// CATATAN: file export DH17S tidak selalu punya kolom "Bin Name" terpisah - kalau tidak ada,
// sistem otomatis pakai "Primary Bin Location" sebagai Bin Name (lihat cleanMasterData_ di Upload.gs).
// "Stock On Hand" dipakai sebagai System Qty di Stock Taking (bukan "Available"), TAPI kalau kolom
// "SOH Held at Bin" tersedia & terisi, itu yang dipakai duluan karena lebih akurat per lokasi bin
// (lihat resolveSystemQty_ di Utils.gs).
var MASTER_REQUIRED_HEADERS = [
  'District Code', 'Stock Code', 'Part No', 'Description',
  'Warehouse ID', 'Available', 'Stock On Hand', 'Primary Bin Location',
  'Last Receipt', 'Last Issued'
];

var MASTER_OPTIONAL_HEADERS = [
  'Bin Name', 'SOH Held at Bin', 'ABC Class', 'Manufacturer', 'Classification', 'Stock Type',
  'Latitude', 'ROP', 'Reorder Qty', 'Safety Stock', 'Last Supplier',
  'Activation Date', 'Location', 'Unit Price'
];

var MASTER_ALL_HEADERS = MASTER_REQUIRED_HEADERS.concat(MASTER_OPTIONAL_HEADERS);

// Alias/variasi nama kolom yang sering muncul di file export Ellipse DH17S.
// Key = nama kolom baku yang dipakai di database, Value = daftar variasi yang dianggap sama
// (dibandingkan setelah dinormalisasi: lowercase, tanpa tanda baca/spasi ganda).
var HEADER_ALIASES = {
  'District Code': ['district code', 'district'],
  'Stock Code': ['stock code', 'stockcode'],
  'Part No': ['part no', 'part number', 'partno', 'part'],
  'Bin Name': ['bin name', 'bin', 'binname'],
  'Description': ['description', 'desc', 'part description', 'item name'],
  'Warehouse ID': ['warehouse id', 'warehouse', 'wh id', 'whid'],
  'Available': ['available', 'available qty', 'avail qty', 'avail'],
  'Stock On Hand': ['stock on hand', 'soh', 'stock on hand qty'],
  'SOH Held at Bin': ['soh held at bin', 'soh bin', 'soh held'],
  'Primary Bin Location': ['primary bin location', 'primary bin', 'primary location', 'primary bin loc'],
  'Last Receipt': ['last receipt', 'last receipt date', 'last recd', 'last receipt dt'],
  'Last Issued': ['last issued', 'last issue', 'last issued date', 'last issue date', 'last issued dt'],
  'ROP': ['rop', 'r o p', 'reorder point'],
  'Last Supplier': ['last supplier', 'last supplier name', 'last supplier id'],
  'Unit Price': ['unit price', 'price', 'harga', 'harga satuan', 'unit cost', 'std unit price', 'standard unit price']
};

var STOCKTAKE_HEADERS = [
  'TransactionID', 'Date', 'Time', 'Week', 'Month', 'User', 'Part Number', 'Stock Code',
  'Description', 'Warehouse', 'Bin', 'System Qty', 'Physical Qty', 'Variance',
  'Remark', 'Photo URL', 'Verification Status', 'Recount Reason', 'Created Date',
  'Random Assignment ID', 'Unit Price', 'Variance Value'
];

var VERIFICATION_HEADERS = [
  'TransactionID', 'Part Number', 'System Qty', 'Physical Qty', 'Verified Qty', 'Variance',
  'Justification', 'Comment', 'Verified By', 'Verified Date', 'Status'
];

var AUDIT_HEADERS = [
  'Date', 'Time', 'User', 'Action', 'Detail', 'Device'
];

var UPLOAD_HISTORY_HEADERS = [
  'Upload Date', 'Uploaded By', 'File Name', 'Total Items', 'Import Status'
];

var USERS_HEADERS = [
  'UserID', 'Name', 'Warehouse', 'Role', 'Status', 'Created Date'
];

var UNREGISTERED_HEADERS = [
  'ID', 'Date', 'Time', 'User', 'Warehouse', 'Part Number', 'Description',
  'Qty', 'Bin', 'Remark', 'Photo URL', 'Status', 'Reviewed By', 'Reviewed Date', 'Review Comment'
];

// Sheet daftar Random Stock Take. 1 baris = 1 part yang di-assign untuk dihitung
// pada tanggal tertentu ("Date"). Baris dengan Status "Pending" yang tanggalnya BUKAN
// hari ini dianggap "Expired" secara otomatis (lihat RandomStockTake.gs) - operator
// tidak akan melihatnya lagi di halaman Stock Taking.
var RANDOM_ASSIGNMENT_HEADERS = [
  'ID', 'Date', 'Part Number', 'Description', 'Warehouse', 'Bin', 'System Qty',
  'Status', 'Created By', 'Created Date'
];

// Sheet akun-akun Admin (multi-admin). Menggantikan sistem lama 1 password tunggal
// yang disimpan di sheet SETTING (key ADMIN_PASSWORD - sudah tidak dipakai lagi,
// dibiarkan saja di sheet SETTING supaya tidak perlu migrasi manual, tidak berbahaya).
var ADMIN_USERS_HEADERS = [
  'AdminID', 'Username', 'Password', 'Name', 'Status', 'Created Date'
];

var SETTING_KEYS = {
  ADMIN_PASSWORD: 'ADMIN_PASSWORD', // legacy, tidak dipakai lagi sejak fitur multi-admin (ADMIN_USERS)
  DAILY_TARGET: 'DAILY_TARGET',
  WAREHOUSE_LIST: 'WAREHOUSE_LIST'
};

/**
 * Jalankan SEKALI SAJA dari editor Apps Script (pilih fungsi setupDatabase, klik Run)
 * untuk membuat semua sheet + header + setting default. AMAN dijalankan ulang kapan
 * saja (idempotent) - sheet yang sudah ada tidak akan ditimpa.
 */
function setupDatabase() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  createSheetIfNotExists_(ss, CONFIG.SHEETS.MASTER_PART, MASTER_ALL_HEADERS);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.STOCKTAKE, STOCKTAKE_HEADERS);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.VERIFICATION, VERIFICATION_HEADERS);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.AUDIT_LOG, AUDIT_HEADERS);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.UPLOAD_HISTORY, UPLOAD_HISTORY_HEADERS);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.SETTING, ['Key', 'Value']);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.USERS, USERS_HEADERS);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.UNREGISTERED, UNREGISTERED_HEADERS);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.RANDOM_ASSIGNMENT, RANDOM_ASSIGNMENT_HEADERS);
  createSheetIfNotExists_(ss, CONFIG.SHEETS.ADMIN_USERS, ADMIN_USERS_HEADERS);

  // Default settings (hanya diisi kalau belum ada)
  if (!getSetting_(SETTING_KEYS.ADMIN_PASSWORD)) {
    setSetting_(SETTING_KEYS.ADMIN_PASSWORD, CONFIG.DEFAULT_ADMIN_PASSWORD);
  }
  if (!getSetting_(SETTING_KEYS.DAILY_TARGET)) {
    setSetting_(SETTING_KEYS.DAILY_TARGET, '200');
  }
  if (!getSetting_(SETTING_KEYS.WAREHOUSE_LIST)) {
    setSetting_(SETTING_KEYS.WAREHOUSE_LIST, 'WH-MAIN,WH-SPAREPART,WH-CONSUMABLE');
  }

  // Seed 1 akun admin default kalau sheet ADMIN_USERS masih kosong
  seedDefaultAdminIfEmpty_();

  Logger.log('Setup selesai! Semua sheet & setting default sudah dibuat. Login admin default -> username: admin / password: ' + CONFIG.DEFAULT_ADMIN_PASSWORD + ' (segera ganti lewat menu Admin > Kelola Admin).');
}

/**
 * MIGRASI UNTUK PROJECT YANG SUDAH BERJALAN (sudah pernah setupDatabase sebelumnya).
 * Jalankan SEKALI dari editor Apps Script setelah update kode ini, supaya:
 * 1. Sheet RANDOM_ASSIGNMENT (kalau Anda sudah buat manual dengan header lama) dilengkapi
 *    kolom yang kurang (ID, System Qty, Created Date) tanpa mengganggu data yang sudah ada.
 * 2. Sheet ADMIN_USERS dibuat + diisi 1 akun admin default (memakai password admin lama
 *    Anda kalau ada, supaya login lama tetap jalan).
 * 3. Kolom "Random Assignment ID" ditambahkan ke STOCKTAKE_TRANSACTION.
 * Aman dijalankan berkali-kali (idempotent).
 */
function migrateV2_RandomStockTakeAndMultiAdmin() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. RANDOM_ASSIGNMENT: buat kalau belum ada sama sekali, atau lengkapi kolom yang kurang
  createSheetIfNotExists_(ss, CONFIG.SHEETS.RANDOM_ASSIGNMENT, RANDOM_ASSIGNMENT_HEADERS);
  ensureColumnExists_(CONFIG.SHEETS.RANDOM_ASSIGNMENT, 'ID', null);
  ensureColumnExists_(CONFIG.SHEETS.RANDOM_ASSIGNMENT, 'System Qty', 'Bin');
  ensureColumnExists_(CONFIG.SHEETS.RANDOM_ASSIGNMENT, 'Created Date', 'Created By');
  forceDateColumnAsText_(CONFIG.SHEETS.RANDOM_ASSIGNMENT, 'Date');

  // 2. STOCKTAKE_TRANSACTION: tambah kolom penanda asal Random Stock Take
  ensureColumnExists_(CONFIG.SHEETS.STOCKTAKE, 'Random Assignment ID', 'Recount Reason');

  // 3. ADMIN_USERS: buat sheet + seed default admin (pakai password lama kalau ada)
  createSheetIfNotExists_(ss, CONFIG.SHEETS.ADMIN_USERS, ADMIN_USERS_HEADERS);
  seedDefaultAdminIfEmpty_();

  Logger.log('Migrasi V2 selesai! RANDOM_ASSIGNMENT & ADMIN_USERS siap dipakai. Silakan hard-refresh Web App.');
}

/**
 * MIGRASI V3 - jalankan SEKALI dari editor Apps Script setelah update kode ini,
 * kalau project Anda SUDAH PERNAH setupDatabase() sebelumnya (sudah ada data).
 * Menambahkan:
 * 1. Kolom "Unit Price" ke MASTER_PART (kalau file Ellipse yang diupload berikutnya
 *    punya kolom harga, otomatis terisi - upload ulang master untuk mengisi datanya).
 * 2. Kolom "Unit Price" & "Variance Value" ke STOCKTAKE_TRANSACTION (dipakai untuk
 *    hitung nilai inventory short/over/balanced dalam Rupiah di menu Report).
 * Aman dijalankan berkali-kali (idempotent) - kolom yang sudah ada tidak diduplikasi.
 */
function migrateV3_UnitPriceAndValue() {
  ensureColumnExists_(CONFIG.SHEETS.MASTER_PART, 'Unit Price', null);
  ensureColumnExists_(CONFIG.SHEETS.STOCKTAKE, 'Unit Price', 'Random Assignment ID');
  ensureColumnExists_(CONFIG.SHEETS.STOCKTAKE, 'Variance Value', 'Unit Price');
  Logger.log('Migrasi V3 selesai! Kolom Unit Price & Variance Value siap dipakai. Upload ulang Master Data (kalau file sumbernya sudah punya kolom harga) supaya Unit Price terisi.');
}

/**
 * MIGRASI V4 - jalankan SEKALI dari editor Apps Script setelah update kode ini, kalau
 * project Anda SUDAH PERNAH setupDatabase() sebelumnya. Menambahkan kolom "Qty" ke
 * UNREGISTERED_PART (laporan part tidak terdaftar sekarang bisa menyertakan estimasi qty
 * yang ditemukan). Kolom "Photo URL" TIDAK perlu migrasi - sekarang bisa menampung LEBIH
 * DARI 1 foto dengan cara disimpan sebagai beberapa URL dipisah koma (baris lama yang cuma
 * punya 1 foto tetap otomatis kompatibel, tidak perlu diapa-apakan).
 */
function migrateV4_UnregisteredQty() {
  ensureColumnExists_(CONFIG.SHEETS.UNREGISTERED, 'Qty', 'Description');
  Logger.log('Migrasi V4 selesai! Kolom Qty siap dipakai di form Laporkan Part Tidak Terdaftar.');
}

/** MIGRASI V5 - jalankan sekali dari editor. Menambah kolom "Stock Code" ke
 *  STOCKTAKE_TRANSACTION. Setelah ini, jalankan repairStockTakeTransactions()
 *  untuk mengisi Stock Code baris-baris lama dari Master Data. */
function migrateV5_StockCode() {
  ensureColumnExists_(CONFIG.SHEETS.STOCKTAKE, 'Stock Code', 'Part Number');
  Logger.log('Migrasi V5 selesai! Jalankan repairStockTakeTransactions() untuk isi Stock Code baris lama.');
}

function seedDefaultAdminIfEmpty_() {
  var adminRows = readSheetAsObjects_(CONFIG.SHEETS.ADMIN_USERS);
  if (adminRows.length > 0) return;

  var legacyPassword = getSetting_(SETTING_KEYS.ADMIN_PASSWORD) || CONFIG.DEFAULT_ADMIN_PASSWORD;
  appendRowObject_(CONFIG.SHEETS.ADMIN_USERS, {
    'AdminID': generateId_('ADM'),
    'Username': 'admin',
    'Password': legacyPassword,
    'Name': 'Administrator',
    'Status': 'Active',
    'Created Date': formatDate_(new Date())
  });
}

/**
 * Tambahkan kolom baru ke sheet yang SUDAH ADA (migrasi), kalau belum punya kolom itu.
 * Dipakai supaya update fitur tidak perlu bikin ulang sheet dari nol.
 * insertAfterHeaderName boleh null -> kolom baru ditambahkan di paling akhir.
 */
function ensureColumnExists_(sheetName, headerName, insertAfterHeaderName) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return;
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  if (headers.indexOf(headerName) !== -1) return; // sudah ada

  var afterIdx = insertAfterHeaderName ? headers.indexOf(insertAfterHeaderName) : -1;
  var insertAtCol = afterIdx !== -1 ? afterIdx + 2 : lastCol + 1; // 1-based, setelah kolom target
  sheet.insertColumnAfter(afterIdx !== -1 ? afterIdx + 1 : lastCol);
  sheet.getRange(1, insertAtCol).setValue(headerName)
    .setFontWeight('bold').setBackground('#1a73e8').setFontColor('#ffffff');
}

function repairAllDates() {
  ensureColumnExists_(CONFIG.SHEETS.VERIFICATION, 'Verified Qty', 'Physical Qty');

  var fixedTrx = repairDatesUsingId_(CONFIG.SHEETS.STOCKTAKE, 'TransactionID', 'TRX-', ['Date'], true);
  var fixedUnreg = repairDatesUsingId_(CONFIG.SHEETS.UNREGISTERED, 'ID', 'UNREG-', ['Date'], false);

  // Kolom Date di AUDIT_LOG & UPLOAD_HISTORY tidak punya ID berpola tanggal untuk dipulihkan,
  // jadi hanya dipaksa Plain Text supaya entry baru ke depan aman (histori lama dibiarkan apa adanya).
  forceDateColumnAsText_(CONFIG.SHEETS.AUDIT_LOG, 'Date');
  forceDateColumnAsText_(CONFIG.SHEETS.UPLOAD_HISTORY, 'Upload Date');
  forceDateColumnAsText_(CONFIG.SHEETS.RANDOM_ASSIGNMENT, 'Date');

  // Rebuild cache pencarian juga, jaga-jaga
  try { rebuildMasterCache_(); } catch (e) {}

  Logger.log(
    'Perbaikan selesai! ' +
    'Kolom "Verified Qty" ditambahkan ke sheet VERIFICATION (kalau belum ada). ' +
    'STOCKTAKE_TRANSACTION: ' + fixedTrx + ' baris diperbaiki tanggalnya. ' +
    'UNREGISTERED_PART: ' + fixedUnreg + ' baris diperbaiki tanggalnya. ' +
    'Kolom Date di semua sheet transaksi sekarang dikunci sebagai Plain Text. ' +
    'Silakan buka ulang Web App (hard refresh) dan cek Dashboard/Report.'
  );
}

/**
 * Kunci kolom "Date"/"Upload Date" sebuah sheet jadi Plain Text (@STRING@),
 * supaya Google Sheets tidak lagi auto-convert teks tanggal jadi Date object.
 */
function forceDateColumnAsText_(sheetName, dateColumnName) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return;
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var colIndex = headers.indexOf(dateColumnName);
  if (colIndex === -1) return;
  var numRows = Math.max(sheet.getMaxRows(), 2000);
  sheet.getRange(2, colIndex + 1, numRows - 1, 1).setNumberFormat('@STRING@');
}

/**
 * Pulihkan kolom Date (dan Week/Month kalau ada) sebuah sheet berdasarkan timestamp
 * yang tertanam di kolom ID (format: PREFIX-YYYYMMDD-HHMMSS-xxxx, aman dari ambiguitas locale).
 * Mengembalikan jumlah baris yang diperbaiki.
 */
function repairDatesUsingId_(sheetName, idColumnName, idPrefix, dateColumnNames, hasWeekMonth) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return 0;

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2) return 0;

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var idColIdx = headers.indexOf(idColumnName);
  var dateColIdx = headers.indexOf('Date');
  var weekColIdx = headers.indexOf('Week');
  var monthColIdx = headers.indexOf('Month');
  if (idColIdx === -1 || dateColIdx === -1) return 0;

  // Kunci dulu kolom Date sebagai Plain Text sebelum menulis ulang nilainya
  var numRows = Math.max(sheet.getMaxRows(), 2000);
  sheet.getRange(2, dateColIdx + 1, numRows - 1, 1).setNumberFormat('@STRING@');
  if (hasWeekMonth && weekColIdx !== -1) sheet.getRange(2, weekColIdx + 1, numRows - 1, 1).setNumberFormat('@STRING@');
  if (hasWeekMonth && monthColIdx !== -1) sheet.getRange(2, monthColIdx + 1, numRows - 1, 1).setNumberFormat('@STRING@');

  var ids = sheet.getRange(2, idColIdx + 1, lastRow - 1, 1).getValues();
  var pattern = new RegExp('^' + idPrefix.replace('-', '\\-') + '(\\d{4})(\\d{2})(\\d{2})-');
  var fixedCount = 0;

  for (var i = 0; i < ids.length; i++) {
    var idVal = String(ids[i][0] || '');
    var match = pattern.exec(idVal);
    if (!match) continue;

    var y = match[1], m = match[2], d = match[3];
    var correctDateStr = d + '/' + m + '/' + y;
    var rowIndex = i + 2;

    sheet.getRange(rowIndex, dateColIdx + 1).setValue(correctDateStr);

    if (hasWeekMonth) {
      var dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
      if (weekColIdx !== -1) sheet.getRange(rowIndex, weekColIdx + 1).setValue(getWeekNumber_(dateObj));
      if (monthColIdx !== -1) sheet.getRange(rowIndex, monthColIdx + 1).setValue(y + '-' + m);
    }
    fixedCount++;
  }
  return fixedCount;
}

/**
 * REPAIR KHUSUS SHEET STOCKTAKE_TRANSACTION - jalankan SEKALI dari editor Apps Script
 * (pilih fungsi ini di dropdown sebelah tombol Run, klik Run, lalu buka View > Logs
 * atau Executions untuk lihat hasilnya). Aman dijalankan berkali-kali (idempotent),
 * TIDAK menghapus baris apa pun - cuma menimpa nilai kolom yang memang salah.
 *
 * *** JALANKAN INI SETELAH UPLOAD ULANG MASTER DATA (bukan sebelumnya) *** - kalau
 * Master Data belum diupload ulang dengan kode versi terbaru, harga yang dipakai untuk
 * mengoreksi di sini juga masih ikut salah.
 *
 * Memperbaiki 3 hal:
 * 1. TANGGAL - baris yang kolom "Date"-nya kosong/rusak dipulihkan dari timestamp yang
 *    tertanam di TransactionID (format PREFIX-YYYYMMDD-HHMMSS-xxxx, dibuat server saat
 *    baris pertama kali disimpan, jadi selalu akurat & kebal locale).
 * 2. VARIANCE - dihitung ulang dari Physical Qty - System Qty, jaga-jaga ada baris lama
 *    yang nilainya sempat tersimpan tidak konsisten.
 * 3. UNIT PRICE & VARIANCE VALUE - baris yang disimpan SAAT Master Data masih kena bug
 *    salah tafsir angka (lihat catatan cleanMasterData_ di Upload.gs) bisa menyimpan
 *    harga yang SALAH TAPI TIDAK NOL - jadi TIDAK ke-cover oleh fallback otomatis di
 *    Report.gs (fallback itu cuma jalan kalau harga tersimpan = 0). Fungsi ini MEMAKSA
 *    hitung ulang Unit Price & Variance Value SEMUA baris dari harga Master Data yang
 *    BERLAKU SEKARANG, menimpa nilai lama berapa pun itu.
 */
function repairStockTakeTransactions() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEETS.STOCKTAKE);
  if (!sheet) { Logger.log('Sheet STOCKTAKE_TRANSACTION tidak ditemukan.'); return; }

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2) { Logger.log('Tidak ada data di STOCKTAKE_TRANSACTION.'); return; }

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var idx = {};
  headers.forEach(function (h, i) { idx[h] = i; });

  var required = ['TransactionID', 'Date', 'Part Number', 'Bin', 'System Qty', 'Physical Qty', 'Variance', 'Unit Price', 'Variance Value'];
  var missing = required.filter(function (h) { return idx[h] === undefined; });
  if (missing.length) {
    Logger.log('Kolom berikut belum ada: ' + missing.join(', ') + '. Jalankan dulu migrateV3_UnitPriceAndValue().');
    return;
  }
  var hasStockCode = idx['Stock Code'] !== undefined;
  if (!hasStockCode) {
    Logger.log('CATATAN: kolom "Stock Code" belum ada - jalankan migrateV5_StockCode() dulu, lalu jalankan ulang repair ini supaya Stock Code ikut diperbaiki.');
  }

  var numRowsFmt = Math.max(sheet.getMaxRows(), 2000);
  sheet.getRange(2, idx['Date'] + 1, numRowsFmt - 1, 1).setNumberFormat('@STRING@');

  var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var priceMap = getMasterPriceMap_();
  var stockCodeMap = hasStockCode ? getMasterStockCodeMap_() : {}; // <-- BARU (fungsi di Report.gs)
  var datePattern = /^TRX-(\d{4})(\d{2})(\d{2})-/;

  var fixedDate = 0, fixedVariance = 0, fixedPrice = 0, fixedStockCode = 0; // <-- tambah fixedStockCode

  for (var i = 0; i < data.length; i++) {
    var row = data[i];

    if (parseDateSafe_(row[idx['Date']]) === null) {
      var m = datePattern.exec(String(row[idx['TransactionID']] || ''));
      if (m) { row[idx['Date']] = m[3] + '/' + m[2] + '/' + m[1]; fixedDate++; }
    }

    var sysQty = toNumber_(row[idx['System Qty']]);
    var phyQty = toNumber_(row[idx['Physical Qty']]);
    var correctVariance = phyQty - sysQty;
    if (toNumber_(row[idx['Variance']]) !== correctVariance) { row[idx['Variance']] = correctVariance; fixedVariance++; }

    var currentPrice = priceMap[row[idx['Part Number']] + '|' + row[idx['Bin']]] || 0;
    var correctVarianceValue = correctVariance * currentPrice;
    var storedPrice = toNumber_(row[idx['Unit Price']]);
    var storedVarianceValue = toNumber_(row[idx['Variance Value']]);
    if (Math.abs(storedPrice - currentPrice) > 0.01 || Math.abs(storedVarianceValue - correctVarianceValue) > 0.01) {
      row[idx['Unit Price']] = currentPrice;
      row[idx['Variance Value']] = correctVarianceValue;
      fixedPrice++;
    }

    // 4. STOCK CODE - BARU: isi/perbaiki dari Master Data
    if (hasStockCode) {
      var correctStockCode = stockCodeMap[row[idx['Part Number']]] || '';
      if (correctStockCode && row[idx['Stock Code']] !== correctStockCode) {
        row[idx['Stock Code']] = correctStockCode;
        fixedStockCode++;
      }
    }
  }

  sheet.getRange(2, 1, data.length, lastCol).setValues(data);

  Logger.log(
    'Repair selesai! Diperiksa: ' + data.length + ' baris. Tanggal: ' + fixedDate +
    '. Variance: ' + fixedVariance + '. Unit Price/Variance Value: ' + fixedPrice +
    '. Stock Code diisi/diperbaiki: ' + fixedStockCode + ' baris.'
  );
}

function createSheetIfNotExists_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#1a73e8').setFontColor('#ffffff');

    // Cegah Google Sheets auto-convert kolom tanggal jadi tipe Date asli (bikin
    // perbandingan string di kode jadi tidak cocok, atau bahkan salah interpretasi locale). Dipaksa Plain Text.
    ['Date', 'Week', 'Month', 'Upload Date', 'Created Date'].forEach(function (colName) {
      var colIndex = headers.indexOf(colName);
      if (colIndex !== -1) {
        sheet.getRange(1, colIndex + 1, 2000, 1).setNumberFormat('@STRING@');
      }
    });
  }
  return sheet;
}

function getSheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    throw new Error('Sheet "' + name + '" tidak ditemukan. Jalankan setupDatabase() terlebih dahulu.');
  }
  return sheet;
}

/**
 * Baca seluruh isi sheet sebagai array of objects (key = header)
 */
function readSheetAsObjects_(sheetName) {
  var sheet = getSheet_(sheetName);
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2) return [];

  var values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];

  return values.map(function (row) {
    var obj = {};
    headers.forEach(function (h, i) {
      obj[h] = row[i];
    });
    return obj;
  });
}

/**
 * Append satu baris (object) ke sheet, urutan otomatis mengikuti header sheet
 */
function appendRowObject_(sheetName, rowObj) {
  var sheet = getSheet_(sheetName);
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var row = headers.map(function (h) {
    return rowObj.hasOwnProperty(h) ? rowObj[h] : '';
  });
  sheet.appendRow(row);
  return row;
}

/**
 * Ganti seluruh isi sheet dengan data baru (dipakai untuk replace MASTER_PART)
 * dataRows: array of arrays (tanpa header)
 */
function replaceSheetData_(sheetName, headers, dataRows) {
  var sheet = getSheet_(sheetName);
  sheet.clear();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#1a73e8').setFontColor('#ffffff');
  if (dataRows.length > 0) {
    sheet.getRange(2, 1, dataRows.length, headers.length).setValues(dataRows);
  }
}

/**
 * Cari baris berdasarkan nilai kolom tertentu, kembalikan { rowIndex, rowValues } atau null
 * rowIndex adalah nomor baris asli di sheet (1-based, termasuk header)
 */
function findRowByColumnValue_(sheetName, columnName, value) {
  var sheet = getSheet_(sheetName);
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2) return null;

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var colIndex = headers.indexOf(columnName);
  if (colIndex === -1) return null;

  var values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][colIndex]) === String(value)) {
      return { rowIndex: i + 2, rowValues: values[i], headers: headers };
    }
  }
  return null;
}

/** Setting helpers */
function getSetting_(key) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEETS.SETTING);
  if (!sheet) return null;
  var data = sheet.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (data[i][0] === key) return data[i][1];
  }
  return null;
}

function setSetting_(key, value) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEETS.SETTING);
  var data = sheet.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (data[i][0] === key) {
      sheet.getRange(i + 1, 2).setValue(value);
      return;
    }
  }
  sheet.appendRow([key, value]);
}