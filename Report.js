/**
 * Report.gs
 * Semua fungsi untuk Dashboard & menu Report (Daily/Weekly/Monthly/Detail).
 */

/**
 * Data untuk Home Dashboard & Dashboard Report
 */
function getDashboardData() {
  try {
    var masterInfo = getMasterInfo().data;
    var trxRows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
    var today = formatDate_(new Date());
    var thisWeek = getWeekNumber_(new Date());
    var thisMonth = getMonthLabel_(new Date());

    var todayRows = trxRows.filter(function (r) { return dateCellToString_(r['Date']) === today; });
    var weekRows = trxRows.filter(function (r) { return r['Week'] === thisWeek; });
    var monthRows = trxRows.filter(function (r) { return r['Month'] === thisMonth; });

    var balanced = trxRows.filter(function (r) { return toNumber_(r['Variance']) === 0; }).length;
    var short = trxRows.filter(function (r) { return toNumber_(r['Variance']) < 0; }).length;
    var over = trxRows.filter(function (r) { return toNumber_(r['Variance']) > 0; }).length;
    var needVerif = trxRows.filter(function (r) { return r['Verification Status'] === 'Need Verification'; }).length;

    var dailyTarget = toNumber_(getSetting_(SETTING_KEYS.DAILY_TARGET)) || 200;

    return successResponse_({
      masterItems: masterInfo.totalItems,
      lastUploadDate: masterInfo.lastUploadDate,
      dailyTarget: dailyTarget,
      todayProgress: todayRows.length,
      weekProgress: weekRows.length,
      monthProgress: monthRows.length,
      totalBalanced: balanced,
      totalShort: short,
      totalOver: over,
      needVerification: needVerif,
      progressPercent: Math.min(100, Math.round((todayRows.length / dailyTarget) * 100))
    });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Laporan Harian - list per tanggal dengan ringkasan
 */
function getDailyReport(dateStr) {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
    var target = dateStr || formatDate_(new Date());
    var filtered = rows.filter(function (r) { return dateCellToString_(r['Date']) === target; });

    return successResponse_(summarizeRows_(filtered, target));
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Laporan Mingguan
 */
function getWeeklyReport(weekStr) {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
    var target = weekStr || getWeekNumber_(new Date());
    var filtered = rows.filter(function (r) { return r['Week'] === target; });

    var summary = summarizeRows_(filtered, target);
    summary.accuracy = summary.itemsCounted > 0 ? Math.round((summary.balanced / summary.itemsCounted) * 100) : 0;
    return successResponse_(summary);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Laporan Bulanan
 */
function getMonthlyReport(monthStr) {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
    var target = monthStr || getMonthLabel_(new Date());
    var filtered = rows.filter(function (r) { return r['Month'] === target; });

    var summary = summarizeRows_(filtered, target);
    summary.accuracy = summary.itemsCounted > 0 ? Math.round((summary.balanced / summary.itemsCounted) * 100) : 0;
    return successResponse_(summary);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Peta harga (Unit Price) semua part dari Master Data saat ini, key = "PartNo|Bin".
 * Dipakai sebagai FALLBACK untuk transaksi lama yang dibuat SEBELUM kolom Unit Price
 * ada/terisi, atau kalau harga di Master Data sudah diupdate setelah transaksi dibuat.
 */
function getMasterPriceMap_() {
  var rows = readSheetAsObjects_(CONFIG.SHEETS.MASTER_PART);
  var map = {};
  rows.forEach(function (r) {
    map[r['Part No'] + '|' + r['Bin Name']] = toNumber_(r['Unit Price']);
  });
  return map;
}

/** Peta Stock Code Master Data saat ini, key = "PartNo". Fallback kalau baris
 *  STOCKTAKE_TRANSACTION belum punya Stock Code tersimpan sendiri (transaksi lama,
 *  dibuat sebelum kolom "Stock Code" ada di STOCKTAKE_TRANSACTION). */
function getMasterStockCodeMap_() {
  var rows = readSheetAsObjects_(CONFIG.SHEETS.MASTER_PART);
  var map = {};
  rows.forEach(function (r) {
    if (!map[r['Part No']]) map[r['Part No']] = r['Stock Code'] || '';
  });
  return map;
}

/**
 * Nilai (Rupiah) 1 baris transaksi. Prioritas: "Variance Value" yang TERSIMPAN di baris
 * (dihitung persis dari harga saat item itu di-stock-take). Kalau baris itu tidak punya
 * Unit Price tersimpan (transaksi lama / migrasi belum dijalankan / harga belum ada saat
 * itu), FALLBACK hitung ulang pakai harga Master Data SAAT INI supaya Report tetap
 * menampilkan nilai (bukan Rp 0) begitu Master Data sudah punya harga.
 */
function resolveRowVarianceValue_(row, priceMap) {
  var storedPrice = toNumber_(row['Unit Price']);
  if (storedPrice > 0) return toNumber_(row['Variance Value']);
  var price = priceMap[row['Part Number'] + '|' + row['Bin']] || 0;
  return toNumber_(row['Variance']) * price;
}

/**
 * Ringkasan qty (Balanced/Short/Over) + PERSENTASE qty, dan ringkasan NILAI (Rupiah,
 * dari "Variance Value" = Variance x Unit Price yang diambil dari Master Data DH17S
 * saat item tsb di-stock-take, dengan FALLBACK ke harga Master Data saat ini kalau
 * baris tsb belum punya harga tersimpan - lihat resolveRowVarianceValue_) + PERSENTASE
 * nilai. Dipakai Dashboard/Daily/Weekly/Monthly Report ("Sheet Summary" nilai inventory).
 *
 * PENTING: persentase qty (berapa % item short/over/balanced dari total item yang
 * dihitung) BEDA maknanya dengan persentase nilai (berapa % dari TOTAL NILAI ABSOLUT
 * selisih yang berasal dari short/over) - keduanya sengaja dihitung terpisah karena
 * bisa sangat berbeda (misal: 1 item mahal short besar bisa mendominasi nilai walau
 * cuma 1 dari 200 item yang dihitung).
 */
function summarizeRows_(rows, label) {
  var priceMap = getMasterPriceMap_();
  var balancedRows = rows.filter(function (r) { return toNumber_(r['Variance']) === 0; });
  var shortRows = rows.filter(function (r) { return toNumber_(r['Variance']) < 0; });
  var overRows = rows.filter(function (r) { return toNumber_(r['Variance']) > 0; });
  var dailyTarget = toNumber_(getSetting_(SETTING_KEYS.DAILY_TARGET)) || 200;

  var balanced = balancedRows.length;
  var short = shortRows.length;
  var over = overRows.length;
  var itemsCounted = rows.length;

  // Nilai (Rupiah) - short/over dihitung dari ABSOLUT nilai (variance x unit price, dengan
  // fallback harga master saat ini) supaya "porsi nilai" short & over sama-sama positif
  // dan bisa dibandingkan/dijumlah wajar.
  var sumAbsValue = function (list) {
    return list.reduce(function (sum, r) { return sum + Math.abs(resolveRowVarianceValue_(r, priceMap)); }, 0);
  };
  var valueBalanced = sumAbsValue(balancedRows); // seharusnya selalu 0, disimpan untuk konsistensi struktur
  var valueShort = sumAbsValue(shortRows);
  var valueOver = sumAbsValue(overRows);
  var valueTotal = valueBalanced + valueShort + valueOver;

  var pct = function (part, total) { return total > 0 ? Math.round((part / total) * 1000) / 10 : 0; };

  return {
    label: label,
    itemsCounted: itemsCounted,
    balanced: balanced,
    short: short,
    over: over,
    progressPercent: Math.min(100, Math.round((itemsCounted / dailyTarget) * 100)),

    // Persentase QTY (dari jumlah item yang dihitung)
    pctQtyBalanced: pct(balanced, itemsCounted),
    pctQtyShort: pct(short, itemsCounted),
    pctQtyOver: pct(over, itemsCounted),

    // Ringkasan NILAI (Rupiah), diambil dari Unit Price Master Data (DH17S) x Variance
    valueBalanced: valueBalanced,
    valueShort: valueShort,
    valueOver: valueOver,
    valueTotal: valueTotal,
    pctValueBalanced: pct(valueBalanced, valueTotal),
    pctValueShort: pct(valueShort, valueTotal),
    pctValueOver: pct(valueOver, valueTotal)
  };
}

/**
 * Detail Report - semua transaksi dengan filter lengkap
 * filters: { dateFrom, dateTo, week, month, user, warehouse, partNo, verificationStatus }
 *
 * CATATAN PERBAIKAN (bug filter tanggal tidak menampilkan data): sebelumnya
 * dateFrom/dateTo dibandingkan pakai `new Date(filters.dateFrom)` (parse UTC jam 00:00),
 * sedangkan tanggal tiap baris (lewat parseDateSafe_) dikunci ke jam 12:00 SIANG di
 * timezone Script (Asia/Makassar). Akibatnya untuk dateTo, baris di HARI TERAKHIR yang
 * dipilih (jam 12:00 siang) selalu > dTo (jam 00:00 UTC), jadi baris hari itu malah
 * ikut TERBUANG dari hasil filter. Sekarang dateFrom/dateTo di-parse pakai fungsi yang
 * SAMA (parseDateSafe_), lalu SENGAJA di-set eksplisit ke awal hari (00:00:00) untuk
 * dateFrom dan akhir hari (23:59:59.999) untuk dateTo - jadi seluruh rentang hari yang
 * dipilih (termasuk hari pertama & terakhir) pasti ikut tampil, apa pun jam internal yang
 * dipakai parseDateSafe_/resolveRowDate_ untuk tanggal baris.
 *
 * Baris dengan tanggal kosong/rusak (resolveRowDate_ null) otomatis DIKELUARKAN dari
 * hasil filter tanggal (bukan ikut lolos atau menyebabkan error).
 *
 * Ditambahkan juga: join ke sheet VERIFICATION untuk kolom "Var Verify" (Verified Qty -
 * System Qty) dan status verifikasi, dipakai tabel Detail Report menu Report.
 */
function getDetailReport(filters) {
  try {
    var rows = getDetailReportFilteredRows_(filters);
    rows.reverse();
    var limited = rows.slice(0, 1000); // batasi 1000 baris untuk TAMPILAN saja, export tetap full (lihat exportReportExcel)
    return successResponse_(attachVerificationInfo_(limited));
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/** Filter inti Detail Report, dipakai getDetailReport (UI, dibatasi 1000) & exportReportExcel (full, tanpa batas). */
function getDetailReportFilteredRows_(filters) {
  filters = filters || {};
  var rows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);

  if (filters.week) rows = rows.filter(function (r) { return r['Week'] === filters.week; });
  if (filters.month) rows = rows.filter(function (r) { return r['Month'] === filters.month; });
  if (filters.user) rows = rows.filter(function (r) { return r['User'] === filters.user; });
  if (filters.warehouse) rows = rows.filter(function (r) { return r['Warehouse'] === filters.warehouse; });
  if (filters.partNo) rows = rows.filter(function (r) { return String(r['Part Number']).toLowerCase().indexOf(String(filters.partNo).toLowerCase()) !== -1; });
  if (filters.verificationStatus) rows = rows.filter(function (r) { return r['Verification Status'] === filters.verificationStatus; });

  if (filters.dateFrom) {
    var dFrom = parseDateSafe_(filters.dateFrom);
    if (dFrom) dFrom.setHours(0, 0, 0, 0); // pastikan mulai dari AWAL hari yang dipilih
    rows = rows.filter(function (r) {
      var d = resolveRowDate_(r, 'TransactionID');
      return d !== null && dFrom !== null && d >= dFrom;
    });
  }
  if (filters.dateTo) {
    var dTo = parseDateSafe_(filters.dateTo);
    if (dTo) dTo.setHours(23, 59, 59, 999); // pastikan sampai AKHIR hari yang dipilih
    rows = rows.filter(function (r) {
      var d = resolveRowDate_(r, 'TransactionID');
      return d !== null && dTo !== null && d <= dTo;
    });
  }
  return rows;
}

/** Tambahkan Date (format string) + Var Verify + Status Verifikasi (join VERIFICATION by TransactionID),
 *  plus Unit Price/Variance Value final (dengan fallback harga Master Data saat ini - lihat
 *  resolveRowVarianceValue_), plus Stock Code final (dengan fallback Master Data saat ini
 *  kalau baris ini belum punya Stock Code tersimpan sendiri - transaksi lama), plus Comment
 *  hasil verifikasi (KHUSUS dipakai export Excel Detail Report). */
function attachVerificationInfo_(rows) {
  var verifRows = readSheetAsObjects_(CONFIG.SHEETS.VERIFICATION);
  var verifMap = {};
  verifRows.forEach(function (v) { verifMap[v['TransactionID']] = v; });
  var priceMap = getMasterPriceMap_();
  var stockCodeMap = getMasterStockCodeMap_();

  return rows.map(function (r) {
    var copy = Object.assign({}, r);
    var resolvedDate = resolveRowDate_(r, 'TransactionID');
    copy['Date'] = resolvedDate ? dateCellToString_(resolvedDate) : dateCellToString_(r['Date']);

    var verif = verifMap[r['TransactionID']];
    if (verif && verif['Verified Qty'] !== '' && verif['Verified Qty'] !== undefined && verif['Verified Qty'] !== null) {
      copy['Var Verify'] = toNumber_(verif['Verified Qty']) - toNumber_(r['System Qty']);
    } else {
      copy['Var Verify'] = null;
    }
    copy['Status Verifikasi'] = r['Verification Status'] || 'Need Verification';

    // "Status After Verify" - KHUSUS dipakai export Excel (menggantikan kolom Status
    // Verifikasi di file Excel, sesuai permintaan). Beda dari "Status Var" (yang dari qty
    // operator) - ini dihitung dari HASIL VERIFIKASI: kalau Qty Verifikasi = System Qty -> Balance.
    if (copy['Var Verify'] === null) {
      copy['Status After Verify'] = 'Belum Diverifikasi';
    } else if (toNumber_(copy['Var Verify']) === 0) {
      copy['Status After Verify'] = 'Balance';
    } else if (toNumber_(copy['Var Verify']) < 0) {
      copy['Status After Verify'] = 'Short';
    } else {
      copy['Status After Verify'] = 'Over';
    }

    // Comment dari sheet VERIFICATION - KHUSUS dipakai export Excel Detail Report.
    // Kosong ('') kalau item ini belum pernah diverifikasi sama sekali.
    copy['Verification Comment'] = verif ? (verif['Comment'] || '') : '';

    // Unit Price/Variance Value FINAL yang ditampilkan (pakai fallback harga master saat
    // ini kalau baris ini belum punya harga tersimpan sendiri).
    var finalValue = resolveRowVarianceValue_(r, priceMap);
    if (toNumber_(r['Unit Price']) <= 0) {
      copy['Unit Price'] = priceMap[r['Part Number'] + '|' + r['Bin']] || 0;
    }
    copy['Variance Value'] = finalValue;

    // Stock Code FINAL - pakai yang tersimpan di baris kalau sudah ada (transaksi baru),
    // fallback ke Master Data kalau belum (transaksi lama sebelum kolom ini ada).
    if (!copy['Stock Code']) {
      copy['Stock Code'] = stockCodeMap[r['Part Number']] || '';
    }

    return copy;
  });
}

/**
 * Detail 1 item untuk modal "Detail Inventory Check" di menu Report > Detail (tombol
 * "view" di kolom Status Verifikasi). Ambil Stock Code dari Master Data (fallback kalau
 * transaksinya belum punya Stock Code sendiri), plus Date/Part Number/Description/Bin/
 * Foto dari transaksi.
 */
function getDetailReportItemView(transactionId) {
  try {
    if (!transactionId) return errorResponse_('TransactionID kosong.');
    var trx = findRowByColumnValue_(CONFIG.SHEETS.STOCKTAKE, 'TransactionID', transactionId);
    if (!trx) return errorResponse_('Transaksi tidak ditemukan.');

    var trxObj = {};
    trx.headers.forEach(function (h, i) { trxObj[h] = trx.rowValues[i]; });

    var stockCode = trxObj['Stock Code'];
    if (!stockCode) {
      var masterResp = getPartDetail(trxObj['Part Number'], trxObj['Bin']);
      stockCode = (masterResp && masterResp.success) ? masterResp.data['Stock Code'] : '';
    }

    return successResponse_({
      date: dateCellToString_(trxObj['Date']),
      stockCode: stockCode || '-',
      partNumber: trxObj['Part Number'],
      description: trxObj['Description'],
      bin: trxObj['Bin'],
      photoUrl: toEmbeddablePhotoUrl_(trxObj['Photo URL'])
    });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Export laporan ke Excel (.xlsx). Membuat Google Sheet sementara, isi data,
 * convert ke xlsx bytes, kembalikan sebagai base64 supaya client bisa langsung download.
 * reportType: 'detail' | 'daily' | 'weekly' | 'monthly'
 */
function exportReportExcel(reportType, filters) {
  var tempSs = null;
  try {
    var rows, headers, summaryLabel;

    if (reportType === 'detail') {
      // PENTING: export pakai getDetailReportFilteredRows_ langsung (BUKAN getDetailReport),
      // supaya file Excel yang di-download berisi SEMUA baris yang cocok filter, bukan hanya
      // 1000 baris pertama yang dibatasi untuk tampilan tabel di layar.
      var filteredRows = getDetailReportFilteredRows_(filters);
      filteredRows.reverse();
      rows = attachVerificationInfo_(filteredRows); // sudah termasuk fallback Unit Price/Variance Value/Stock Code + Comment verifikasi
      // "Status Verifikasi" SENGAJA tidak dimasukkan ke export Excel (diganti "Status After
      // Verify" yang mencerminkan hasil bandingan Qty Verifikasi vs System Qty) - tetap ada
      // di tabel on-screen Report > Detail seperti biasa (tidak berubah).
      headers = STOCKTAKE_HEADERS.concat(['Var Verify', 'Status After Verify', 'Verification Comment']);
      summaryLabel = 'Detail Report (filtered)';
    } else {
      // Untuk daily/weekly/monthly, export raw transaction yang match filter
      var allRows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
      var key = reportType === 'daily' ? 'Date' : (reportType === 'weekly' ? 'Week' : 'Month');
      var val = filters && filters.value;
      var matched = allRows.filter(function (r) { return String(r[key]) === String(val); });

      // Terapkan fallback Unit Price/Variance Value/Stock Code yang sama seperti Detail
      // Report, supaya transaksi lama (sebelum kolom-kolom ini ada/terisi) tetap lengkap di Excel.
      var priceMap = getMasterPriceMap_();
      var stockCodeMap = getMasterStockCodeMap_();
      rows = matched.map(function (r) {
        var copy = Object.assign({}, r);
        copy['Date'] = dateCellToString_(r['Date']);
        var finalValue = resolveRowVarianceValue_(r, priceMap);
        if (toNumber_(r['Unit Price']) <= 0) {
          copy['Unit Price'] = priceMap[r['Part Number'] + '|' + r['Bin']] || 0;
        }
        copy['Variance Value'] = finalValue;
        if (!copy['Stock Code']) {
          copy['Stock Code'] = stockCodeMap[r['Part Number']] || '';
        }
        return copy;
      });
      headers = STOCKTAKE_HEADERS;
      summaryLabel = reportType.charAt(0).toUpperCase() + reportType.slice(1) + ' Report - ' + (val || '-');
    }

    var unitPriceColIdx = headers.indexOf('Unit Price');
    var varianceValueColIdx = headers.indexOf('Variance Value');
    var dataRows = rows.map(function (r) { return headers.map(function (h) { return r[h] !== undefined ? r[h] : ''; }); });

    tempSs = SpreadsheetApp.create('Export_' + reportType + '_' + new Date().getTime());
    var sheet = tempSs.getSheets()[0];
    sheet.setName('Data');
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#1a73e8').setFontColor('#ffffff');
    if (dataRows.length > 0) {
      sheet.getRange(2, 1, dataRows.length, headers.length).setValues(dataRows);
      // Format kolom Unit Price & Variance Value sebagai mata uang Rupiah supaya nilai
      // uangnya langsung terlihat jelas saat file Excel dibuka.
      if (unitPriceColIdx !== -1) sheet.getRange(2, unitPriceColIdx + 1, dataRows.length, 1).setNumberFormat('"Rp" #,##0');
      if (varianceValueColIdx !== -1) sheet.getRange(2, varianceValueColIdx + 1, dataRows.length, 1).setNumberFormat('"Rp" #,##0');
    }
    sheet.autoResizeColumns(1, headers.length);

    // ============ SHEET SUMMARY (qty & nilai, Balanced/Short/Over + persentase) ============
    var summary = summarizeRows_(rows, summaryLabel);
    writeExportSummarySheet_(tempSs, summary, summaryLabel);

    SpreadsheetApp.flush();

    var url = 'https://docs.google.com/spreadsheets/d/' + tempSs.getId() + '/export?format=xlsx';
    var response = UrlFetchApp.fetch(url, {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }
    });
    var base64 = Utilities.base64Encode(response.getBlob().getBytes());

    // Hapus file sementara
    DriveApp.getFileById(tempSs.getId()).setTrashed(true);

    return successResponse_({
      base64: base64,
      fileName: 'Report_' + reportType + '_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd_HHmmss') + '.xlsx'
    });
  } catch (e) {
    try { if (tempSs) DriveApp.getFileById(tempSs.getId()).setTrashed(true); } catch (e2) {}
    return errorResponse_('Gagal export: ' + e.message);
  }
}

/**
 * Tulis sheet "Summary" di workbook export - ringkasan qty (Balanced/Short/Over) +
 * persentase qty, dan ringkasan nilai (Rupiah) + persentase nilai, plus grand total.
 */
function writeExportSummarySheet_(tempSs, summary, label) {
  var sheet = tempSs.insertSheet('Summary', 0); // taruh di posisi pertama (paling kiri)

  sheet.getRange('A1').setValue('Ringkasan: ' + label).setFontWeight('bold').setFontSize(13);
  sheet.getRange('A2').setValue('Dibuat: ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm') + ' (Asia/Makassar)')
    .setFontColor('#5f6368').setFontSize(10);

  var headerRow = ['Status', 'Qty', '% Qty', 'Nilai (Rp)', '% Nilai'];
  sheet.getRange(4, 1, 1, headerRow.length).setValues([headerRow])
    .setFontWeight('bold').setBackground('#1a73e8').setFontColor('#ffffff');

  var dataRows = [
    ['Balanced', summary.balanced, summary.pctQtyBalanced / 100, summary.valueBalanced, summary.pctValueBalanced / 100],
    ['Short', summary.short, summary.pctQtyShort / 100, summary.valueShort, summary.pctValueShort / 100],
    ['Over', summary.over, summary.pctQtyOver / 100, summary.valueOver, summary.pctValueOver / 100],
    ['TOTAL', summary.itemsCounted, 1, summary.valueTotal, 1]
  ];
  var range = sheet.getRange(5, 1, dataRows.length, headerRow.length);
  range.setValues(dataRows);
  sheet.getRange(5, 3, dataRows.length, 1).setNumberFormat('0.0%');
  sheet.getRange(5, 5, dataRows.length, 1).setNumberFormat('0.0%');
  sheet.getRange(5, 4, dataRows.length, 1).setNumberFormat('"Rp" #,##0');
  sheet.getRange(8, 1, 1, headerRow.length).setFontWeight('bold').setBackground('#f5f7fa'); // baris TOTAL ditebalkan

  sheet.getRange('A10').setValue('Catatan: Nilai (Rp) dihitung dari Unit Price di Master Data (upload DH17S) x selisih (variance) qty hasil stock take. Kalau baris transaksi belum punya harga tersimpan, dipakai harga Master Data yang berlaku saat ini.')
    .setFontColor('#5f6368').setFontSize(9).setWrap(true);
  sheet.setColumnWidth(1, 120);
  sheet.autoResizeColumns(2, 4);
}