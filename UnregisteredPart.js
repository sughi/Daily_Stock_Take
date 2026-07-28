/**
 * UnregisteredPart.gs
 * Fitur pelaporan Part Number yang diketik user tapi tidak ditemukan di MASTER_PART.
 * Dilaporkan supaya Admin bisa review & cek manual (kemungkinan part baru,
 * salah ketik, atau memang belum terdaftar di Ellipse).
 */

/**
 * Simpan laporan part tidak terdaftar (dari halaman Stock Taking, saat search kosong)
 * payload: { user, warehouse, partNo, description, qty, bin, remark, photosBase64: [...] }
 * (photosBase64 = array, mendukung lebih dari 1 foto; tetap terima payload.photoBase64
 * tunggal untuk kompatibilitas kalau ada pemanggil lama)
 */
function reportUnregisteredPart(payload) {
  try {
    if (!payload || !payload.partNo) return errorResponse_('Part Number wajib diisi.');

    var now = new Date();
    var photosBase64 = payload.photosBase64 && payload.photosBase64.length ? payload.photosBase64 : (payload.photoBase64 ? [payload.photoBase64] : []);

    // Simpan SEMUA foto yang dikirim, gabungkan URL-nya dipisah koma di kolom "Photo URL".
    var photoUrls = photosBase64.map(function (base64, idx) {
      var fileName = 'UNREG_' + payload.partNo + '_' + Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyyMMddHHmmss') + '_' + (idx + 1) + '.jpg';
      return savePhotoToDrive_(base64, fileName, 'Unregistered_Part_Photos');
    }).filter(function (url) { return !!url; });

    var id = generateId_('UNREG');
    appendRowObject_(CONFIG.SHEETS.UNREGISTERED, {
      'ID': id,
      'Date': formatDate_(now),
      'Time': formatTime_(now),
      'User': payload.user || 'unknown',
      'Warehouse': payload.warehouse || '',
      'Part Number': payload.partNo,
      'Description': payload.description || '',
      'Qty': toNumber_(payload.qty),
      'Bin': payload.bin || '',
      'Remark': payload.remark || '',
      'Photo URL': photoUrls.join(','),
      'Status': 'Pending Review',
      'Reviewed By': '',
      'Reviewed Date': '',
      'Review Comment': ''
    });

    logAudit_(payload.user, 'Report Unregistered Part', 'Part: ' + payload.partNo + ' (Qty: ' + toNumber_(payload.qty) + ')');

    return successResponse_({ id: id });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ambil daftar laporan part tidak terdaftar (untuk halaman review Admin)
 * filters: { status } - default 'Pending Review'
 */
function getUnregisteredParts(filters) {
  try {
    filters = filters || {};
    var status = filters.status || 'Pending Review';
    var rows = readSheetAsObjects_(CONFIG.SHEETS.UNREGISTERED);
    var result = rows.filter(function (r) { return status === 'All' ? true : r['Status'] === status; });
    result.reverse();
    result = result.map(function (r) {
      var copy = Object.assign({}, r);
      // "Photo URL" bisa berisi beberapa URL dipisah koma (multi-foto) - dipecah jadi array
      // "photoUrls" supaya modal review bisa menampilkan semuanya sebagai galeri.
      var rawUrls = String(r['Photo URL'] || '').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return !!s; });
      copy['photoUrls'] = rawUrls.map(function (u) { return toEmbeddablePhotoUrl_(u); });
      copy['Photo URL'] = copy['photoUrls'][0] || ''; // tetap sediakan field lama utk kompatibilitas
      return copy;
    });
    return successResponse_(result);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Export daftar laporan Part Tidak Terdaftar ke Excel (.xlsx).
 * filters: { status } - default 'All' (export semua status kalau tidak dispesifikkan)
 */
function exportUnregisteredReport(filters) {
  var tempSs = null;
  try {
    filters = filters || {};
    var status = filters.status || 'All';
    var rows = readSheetAsObjects_(CONFIG.SHEETS.UNREGISTERED);
    var filtered = rows.filter(function (r) { return status === 'All' ? true : r['Status'] === status; });
    filtered.reverse();

    var headers = UNREGISTERED_HEADERS;
    var dataRows = filtered.map(function (r) { return headers.map(function (h) { return r[h] !== undefined ? r[h] : ''; }); });

    tempSs = SpreadsheetApp.create('Export_UnregisteredPart_' + new Date().getTime());
    var sheet = tempSs.getSheets()[0];
    sheet.setName('Part Tidak Terdaftar');
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#1a73e8').setFontColor('#ffffff');
    if (dataRows.length > 0) sheet.getRange(2, 1, dataRows.length, headers.length).setValues(dataRows);
    sheet.autoResizeColumns(1, headers.length);

    // Sheet ringkasan kecil: jumlah per status
    var summarySheet = tempSs.insertSheet('Summary', 0);
    var byStatus = {};
    filtered.forEach(function (r) { var s = r['Status'] || '-'; byStatus[s] = (byStatus[s] || 0) + 1; });
    summarySheet.getRange('A1').setValue('Ringkasan Part Tidak Terdaftar').setFontWeight('bold').setFontSize(13);
    summarySheet.getRange('A2').setValue('Total: ' + filtered.length + ' laporan').setFontColor('#5f6368');
    var sRow = 4;
    summarySheet.getRange(sRow, 1, 1, 2).setValues([['Status', 'Jumlah']]).setFontWeight('bold').setBackground('#1a73e8').setFontColor('#ffffff');
    Object.keys(byStatus).forEach(function (s, i) {
      summarySheet.getRange(sRow + 1 + i, 1, 1, 2).setValues([[s, byStatus[s]]]);
    });
    summarySheet.autoResizeColumns(1, 2);

    SpreadsheetApp.flush();
    var url = 'https://docs.google.com/spreadsheets/d/' + tempSs.getId() + '/export?format=xlsx';
    var response = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
    var base64 = Utilities.base64Encode(response.getBlob().getBytes());
    DriveApp.getFileById(tempSs.getId()).setTrashed(true);

    return successResponse_({
      base64: base64,
      fileName: 'Report_UnregisteredPart_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd_HHmmss') + '.xlsx'
    });
  } catch (e) {
    try { if (tempSs) DriveApp.getFileById(tempSs.getId()).setTrashed(true); } catch (e2) {}
    return errorResponse_('Gagal export: ' + e.message);
  }
}

/**
 * Tandai laporan sudah direview
 * payload: { id, reviewedBy, comment, status } - status: 'Reviewed' | 'Added to Master' | 'Rejected'
 */
function reviewUnregisteredPart(payload) {
  try {
    if (!payload || !payload.id) return errorResponse_('ID laporan wajib ada.');
    var found = findRowByColumnValue_(CONFIG.SHEETS.UNREGISTERED, 'ID', payload.id);
    if (!found) return errorResponse_('Data tidak ditemukan.');

    var sheet = getSheet_(CONFIG.SHEETS.UNREGISTERED);
    var headers = found.headers;
    var now = new Date();

    var updates = {
      'Status': payload.status || 'Reviewed',
      'Reviewed By': payload.reviewedBy || '',
      'Reviewed Date': formatDate_(now) + ' ' + formatTime_(now),
      'Review Comment': payload.comment || ''
    };

    Object.keys(updates).forEach(function (key) {
      var colIndex = headers.indexOf(key);
      if (colIndex !== -1) sheet.getRange(found.rowIndex, colIndex + 1).setValue(updates[key]);
    });

    logAudit_(payload.reviewedBy, 'Review Unregistered Part', 'ID: ' + payload.id + ' | Status: ' + updates['Status']);

    return successResponse_(true);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Hitung jumlah laporan pending (dipakai untuk badge notifikasi di menu, opsional)
 */
function getUnregisteredPendingCount() {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.UNREGISTERED);
    var count = rows.filter(function (r) { return r['Status'] === 'Pending Review'; }).length;
    return successResponse_(count);
  } catch (e) {
    return errorResponse_(e.message);
  }
}
