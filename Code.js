/**
 * Code.gs
 * Entry point Web App (doGet) + fungsi-fungsi umum yang dipanggil langsung dari client
 * (setting, dsb).
 *
 * CATATAN: fungsi adminLogin() dan changeAdminPassword() yang DULU ada di file ini
 * SUDAH DIPINDAH ke AdminAccounts.gs (mendukung multi-akun admin). Jangan tambahkan
 * lagi fungsi dengan nama sama di file ini - Apps Script tidak akan memberi error
 * kalau ada 2 fungsi bernama sama di file berbeda, tapi salah satunya akan diam-diam
 * "menang" secara tidak konsisten tergantung urutan file di project.
 */

/**
 * FUNGSI DIAGNOSA - jalankan manual dari editor Apps Script (pilih function ini di dropdown, klik Run),
 * lalu buka View > Logs (atau Ctrl+Enter) untuk lihat hasilnya.
 * Berguna untuk cek apakah masalah ada di DATA/KODE, atau cuma soal Web App belum di-deploy ulang.
 */
function debugCheckData() {
  var today = formatDate_(new Date());
  Logger.log('=== DEBUG CHECK ===');
  Logger.log('Tanggal server hari ini (formatDate_): ' + today);
  Logger.log('Timezone script: ' + Session.getScriptTimeZone());

  var sheet = getSheet_(CONFIG.SHEETS.STOCKTAKE);
  var lastRow = sheet.getLastRow();
  Logger.log('Jumlah baris di STOCKTAKE_TRANSACTION (termasuk header): ' + lastRow);

  if (lastRow >= 2) {
    var sample = sheet.getRange(2, 1, Math.min(5, lastRow - 1), sheet.getLastColumn()).getValues();
    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var dateColIdx = headers.indexOf('Date');
    sample.forEach(function (row, i) {
      var rawDateVal = row[dateColIdx];
      Logger.log('Baris ' + (i + 2) + ' - Date mentah: [' + rawDateVal + '] tipe: ' + (rawDateVal instanceof Date ? 'Date object' : typeof rawDateVal) + ' -> setelah dateCellToString_: ' + dateCellToString_(rawDateVal) + ' -> cocok hari ini? ' + (dateCellToString_(rawDateVal) === today));
    });
  }

  var dailyResult = getDailyReport(today);
  Logger.log('Hasil getDailyReport(hari ini): ' + JSON.stringify(dailyResult));

  var dashResult = getDashboardData();
  Logger.log('Hasil getDashboardData(): ' + JSON.stringify(dashResult));

  var usersRows = readSheetAsObjects_(CONFIG.SHEETS.USERS);
  Logger.log('Isi sheet USERS: ' + JSON.stringify(usersRows));

  Logger.log('=== SELESAI - screenshot/copy log ini kalau masih bermasalah ===');
}

/**
 * TES PALING DASAR - tidak baca/tulis sheet sama sekali, cuma test round-trip
 * komunikasi client-server. Kalau INI SAJA gagal (null/error), berarti masalahnya
 * di level deployment/otorisasi, bukan di logika kode manapun.
 *
 * Cara tes: buka Web App, tekan F12 > Console, lalu paste & Enter:
 * google.script.run.withSuccessHandler(r=>console.log('PING OK:', r)).withFailureHandler(e=>console.log('PING GAGAL:', e)).ping()
 */
function ping() {
  return { success: true, data: 'pong', serverTime: new Date().toString() };
}

/**
 * TES KHUSUS - jalankan manual dari editor untuk cek apakah pencarian 1 part
 * di Master Data (65rb+ baris) berjalan cepat & benar, atau justru bermasalah.
 * Ganti 'HF30947' dengan Part Number apapun yang mau dicek.
 */
function testGetPartDetail() {
  var startTime = new Date().getTime();
  var result = getPartDetail('HF30947');
  var duration = new Date().getTime() - startTime;
  Logger.log('Waktu proses: ' + duration + ' ms');
  Logger.log('Hasil: ' + JSON.stringify(result));
}

/**
 * TES KHUSUS - jalankan manual untuk cek getVerificationDetail dengan TransactionID asli.
 * Ganti nilai di dalam tanda kutip dengan TransactionID yang ada di sheet VERIFICATION Anda
 * (kolom A, contoh: TRX-20260703-054242-6002).
 */
function testGetVerificationDetail() {
  var rows = readSheetAsObjects_(CONFIG.SHEETS.VERIFICATION);
  if (rows.length === 0) {
    Logger.log('Sheet VERIFICATION kosong, tidak ada yang bisa dites.');
    return;
  }
  var sampleId = rows[0]['TransactionID'];
  Logger.log('Menguji dengan TransactionID: ' + sampleId);

  var startTime = new Date().getTime();
  var result = getVerificationDetail(sampleId);
  var duration = new Date().getTime() - startTime;
  Logger.log('Waktu proses: ' + duration + ' ms');
  Logger.log('Hasil: ' + JSON.stringify(result));
}

function doGet(e) {
  var template = HtmlService.createTemplateFromFile('Index');
  return template.evaluate()
    .setTitle('Warehouse Cycle Count')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Include fragment HTML lain ke dalam template (dipakai di Index.html)
 * Contoh: <?!= include('Dashboard'); ?>
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Ambil setting umum (daily target, daftar warehouse) untuk ditampilkan di halaman Admin/Setting
 */
function getAppSettings() {
  try {
    return successResponse_({
      dailyTarget: getSetting_(SETTING_KEYS.DAILY_TARGET),
      warehouseList: (getSetting_(SETTING_KEYS.WAREHOUSE_LIST) || '').split(',').map(function (w) { return w.trim(); }).filter(Boolean)
    });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Simpan setting umum dari halaman Admin
 */
function saveAppSettings(payload) {
  try {
    if (payload.dailyTarget !== undefined) setSetting_(SETTING_KEYS.DAILY_TARGET, payload.dailyTarget);
    if (payload.warehouseList !== undefined) setSetting_(SETTING_KEYS.WAREHOUSE_LIST, payload.warehouseList);
    logAudit_('admin', 'Update Setting', JSON.stringify(payload));
    return successResponse_(true);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ambil daftar upload history (untuk halaman History)
 */
function getUploadHistory() {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.UPLOAD_HISTORY);
    rows.reverse();
    return successResponse_(rows);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ambil daftar distinct user (dari transaksi) - dipakai untuk filter report
 */
function getDistinctUsers() {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
    var set = {};
    rows.forEach(function (r) { if (r['User']) set[r['User']] = true; });
    return successResponse_(Object.keys(set).sort());
  } catch (e) {
    return errorResponse_(e.message);
  }
}
