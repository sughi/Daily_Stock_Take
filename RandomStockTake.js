/**
 * RandomStockTake.gs  (FILE BARU)
 * Fitur "Random Stock Take": Admin/Supervisor membuat daftar part ACAK yang harus
 * dihitung operator pada HARI ITU JUGA. Hasil hitungnya tetap masuk ke sheet
 * STOCKTAKE_TRANSACTION yang sama seperti Stock Taking biasa (lihat StockTake.gs -
 * kolom "Random Assignment ID" dipakai untuk menandai asalnya).
 *
 * Daftar random OTOMATIS dianggap kadaluarsa ("Expired") begitu tanggal berganti -
 * TIDAK pakai time-based trigger, cukup dibandingkan kolom "Date" vs tanggal hari ini
 * setiap kali daftar dibaca. Ini sederhana & tidak butuh setup trigger tambahan.
 */

/**
 * Generate daftar random assignment untuk HARI INI, diambil acak dari MASTER_PART.
 * payload: { warehouse (optional filter), count, createdBy }
 * System Qty tiap item diambil dengan resolveSystemQty_ (prioritas "SOH Held at Bin").
 */
function generateRandomAssignments(payload) {
  try {
    if (!payload || !payload.count || toNumber_(payload.count) <= 0) {
      return errorResponse_('Jumlah part wajib diisi (lebih dari 0).');
    }
    var count = Math.floor(toNumber_(payload.count));
    var today = formatDate_(new Date());

    var masterSheet = getSheet_(CONFIG.SHEETS.MASTER_PART);
    var lastRow = masterSheet.getLastRow();
    var lastCol = masterSheet.getLastColumn();
    if (lastRow < 2) return errorResponse_('Master Data masih kosong. Silakan upload master terlebih dahulu.');

    var headers = masterSheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var allRows = masterSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    var idxPart = headers.indexOf('Part No');
    var idxDesc = headers.indexOf('Description');
    var idxWh = headers.indexOf('Warehouse ID');
    var idxBin = headers.indexOf('Bin Name');
    var idxSoh = headers.indexOf('Stock On Hand');
    var idxSohBin = headers.indexOf('SOH Held at Bin');

    var pool = allRows.filter(function (row) {
      if (!row[idxPart]) return false;
      if (payload.warehouse && String(row[idxWh]) !== String(payload.warehouse)) return false;
      return true;
    });

    // Jangan assign ulang kombinasi Part+Bin yang HARI INI sudah ada di daftar (Pending/Done)
    var existingToday = readSheetAsObjects_(CONFIG.SHEETS.RANDOM_ASSIGNMENT)
      .filter(function (r) { return dateCellToString_(r['Date']) === today; });
    var existingKeys = {};
    existingToday.forEach(function (r) { existingKeys[r['Part Number'] + '||' + r['Bin']] = true; });

    pool = pool.filter(function (row) {
      var key = row[idxPart] + '||' + (idxBin !== -1 ? row[idxBin] : '');
      return !existingKeys[key];
    });

    if (pool.length === 0) {
      return errorResponse_('Tidak ada part yang bisa di-random (mungkin semua part sudah masuk daftar hari ini, atau filter warehouse tidak ada datanya).');
    }

    // Kocok acak (Fisher-Yates), lalu ambil sejumlah `count`
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    var picked = pool.slice(0, Math.min(count, pool.length));
    var now = new Date();

    picked.forEach(function (row) {
      var masterObj = {
        'Stock On Hand': idxSoh !== -1 ? row[idxSoh] : '',
        'SOH Held at Bin': idxSohBin !== -1 ? row[idxSohBin] : ''
      };
      appendRowObject_(CONFIG.SHEETS.RANDOM_ASSIGNMENT, {
        'ID': generateId_('RND'),
        'Date': today,
        'Part Number': row[idxPart],
        'Description': idxDesc !== -1 ? row[idxDesc] : '',
        'Warehouse': idxWh !== -1 ? row[idxWh] : '',
        'Bin': idxBin !== -1 ? row[idxBin] : '',
        'System Qty': resolveSystemQty_(masterObj),
        'Status': 'Pending',
        'Created By': payload.createdBy || 'admin',
        'Created Date': formatDate_(now) + ' ' + formatTime_(now)
      });
    });

    logAudit_(payload.createdBy, 'Generate Random Stock Take', 'Jumlah: ' + picked.length + (payload.warehouse ? ' | WH: ' + payload.warehouse : ' | Semua WH'));

    return successResponse_({ generated: picked.length });
  } catch (e) {
    return errorResponse_('Gagal generate random list: ' + e.message);
  }
}

/**
 * Ambil daftar random assignment.
 * filters: { scope: 'today' | 'all' (default 'today'), status: 'Pending' | 'Done' | 'Expired' | 'All' }
 * - Dipakai di dropdown "Random Stock Take" (Stock Taking): scope 'today', status 'Pending'.
 * - Dipakai di halaman Admin untuk melihat daftar hari ini: scope 'today', status 'All'.
 * Baris berstatus "Pending" yang tanggalnya BUKAN hari ini otomatis ditampilkan (dan
 * disimpan) sebagai "Expired".
 */
function getRandomAssignments(filters) {
  try {
    filters = filters || {};
    var today = formatDate_(new Date());
    var rows = readSheetAsObjects_(CONFIG.SHEETS.RANDOM_ASSIGNMENT);

    // Housekeeping: tandai baris Pending yang sudah lewat hari sebagai Expired di sheet.
    // Best-effort - kalau gagal, tidak fatal, tetap lanjut pakai data yang sudah dibaca.
    try { expireOldRandomAssignments_(rows, today); } catch (eExp) {
      Logger.log('expireOldRandomAssignments_ gagal (tidak fatal): ' + eExp.message);
    }

    var scope = filters.scope || 'today';
    var result = rows.filter(function (r) {
      if (scope === 'today') return dateCellToString_(r['Date']) === today;
      return true;
    });

    result = result.map(function (r) {
      var copy = Object.assign({}, r);
      copy['Date'] = dateCellToString_(r['Date']);
      if (copy['Date'] !== today && copy['Status'] === 'Pending') copy['Status'] = 'Expired';
      return copy;
    });

    if (filters.status && filters.status !== 'All') {
      result = result.filter(function (r) { return r['Status'] === filters.status; });
    }

    result.reverse();
    return successResponse_(result);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Update status baris "Pending" yang tanggalnya BUKAN hari ini jadi "Expired" langsung
 * di sheet (bukan cuma tampilan) - supaya konsisten kalau dibuka lewat cara lain (misal
 * export atau dibuka manual di Spreadsheet). Dipanggil otomatis tiap getRandomAssignments().
 */
function expireOldRandomAssignments_(rows, today) {
  var sheet = getSheet_(CONFIG.SHEETS.RANDOM_ASSIGNMENT);
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var statusCol = headers.indexOf('Status');
  var dateCol = headers.indexOf('Date');
  if (statusCol === -1 || dateCol === -1) return;

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r['Status'] === 'Pending' && dateCellToString_(r['Date']) !== today) {
      sheet.getRange(i + 2, statusCol + 1).setValue('Expired');
    }
  }
}

/**
 * Tandai 1 assignment sebagai selesai dihitung. Dipanggil otomatis dari
 * saveStockTake() (StockTake.gs) kalau payload-nya membawa randomAssignmentId.
 */
function markRandomAssignmentDone_(id) {
  var found = findRowByColumnValue_(CONFIG.SHEETS.RANDOM_ASSIGNMENT, 'ID', id);
  if (!found) return;
  var sheet = getSheet_(CONFIG.SHEETS.RANDOM_ASSIGNMENT);
  var colIndex = found.headers.indexOf('Status');
  if (colIndex !== -1) sheet.getRange(found.rowIndex, colIndex + 1).setValue('Done');
}

/**
 * Hapus seluruh daftar random HARI INI (dipakai Admin kalau salah generate / mau reset).
 * Baris hari-hari sebelumnya (histori) TIDAK terpengaruh.
 */
function clearTodayRandomAssignments(adminUser) {
  try {
    var sheet = getSheet_(CONFIG.SHEETS.RANDOM_ASSIGNMENT);
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return successResponse_({ deleted: 0 });

    var today = formatDate_(new Date());
    var rows = readSheetAsObjects_(CONFIG.SHEETS.RANDOM_ASSIGNMENT);
    var deleted = 0;

    // Hapus dari baris paling bawah dulu supaya index baris di atasnya tidak bergeser
    for (var i = rows.length - 1; i >= 0; i--) {
      if (dateCellToString_(rows[i]['Date']) === today) {
        sheet.deleteRow(i + 2);
        deleted++;
      }
    }

    logAudit_(adminUser, 'Clear Random Stock Take', 'Dihapus: ' + deleted + ' item hari ini');
    return successResponse_({ deleted: deleted });
  } catch (e) {
    return errorResponse_(e.message);
  }
}
