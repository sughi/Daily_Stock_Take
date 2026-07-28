/**
 * List Verification (halaman depan menu Verification) - join VERIFICATION +
 * STOCKTAKE_TRANSACTION by TransactionID, plus Stock Code & Bin (tampil langsung di
 * tabel utama, bukan cuma di modal detail).
 * filters: { status, warehouse, partNo, dateFrom, dateTo }
 */
function getVerificationList(filters) {
  try {
    filters = filters || {};
    var verifRows = readSheetAsObjects_(CONFIG.SHEETS.VERIFICATION);
    var trxRows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);

    // index transaksi by TransactionID untuk join cepat
    var trxMap = {};
    trxRows.forEach(function (t) { trxMap[t['TransactionID']] = t; });

    // Stock Code: pakai yang tersimpan di transaksi kalau ada (baru), fallback ke Master
    // Data kalau belum (transaksi lama sebelum kolom "Stock Code" ada di STOCKTAKE_TRANSACTION).
    var stockCodeMap = getMasterStockCodeMap_();

    var status = filters.status || 'Pending';
    var result = verifRows
      .filter(function (v) { return status === 'All' ? true : v['Status'] === status; })
      .map(function (v) {
        var trx = trxMap[v['TransactionID']] || {};
        var resolvedDate = resolveRowDate_(trx, 'TransactionID');
        var stockCode = trx['Stock Code'] || stockCodeMap[v['Part Number'] + '|' + trx['Bin']] || '';
        return {
          transactionId: v['TransactionID'],
          partNo: v['Part Number'],
          stockCode: stockCode,
          description: trx['Description'] || trx['Desc'] || '', // Mencegah kosong jika nama header di Sheet adalah 'Desc'
          warehouse: trx['Warehouse'] || '',
          bin: trx['Bin'] || '',
          date: resolvedDate ? dateCellToString_(resolvedDate) : (dateCellToString_(trx['Date']) || ''),
          systemQty: v['System Qty'],
          physicalQty: v['Physical Qty'],
          variance: v['Variance'],
          status: v['Status'],
          photoUrl: toEmbeddablePhotoUrl_(trx['Photo URL']),
          _sortDate: resolvedDate
        };
      });

    if (filters.warehouse) {
      result = result.filter(function (r) { return r.warehouse === filters.warehouse; });
    }
    if (filters.partNo) {
      var q = String(filters.partNo).toLowerCase();
      result = result.filter(function (r) { return String(r.partNo).toLowerCase().indexOf(q) !== -1; });
    }
    if (filters.dateFrom) {
      var dFrom = parseDateSafe_(filters.dateFrom);
      if (dFrom) dFrom.setHours(0, 0, 0, 0);
      result = result.filter(function (r) { return r._sortDate !== null && dFrom !== null && r._sortDate >= dFrom; });
    }
    if (filters.dateTo) {
      var dTo = parseDateSafe_(filters.dateTo);
      if (dTo) dTo.setHours(23, 59, 59, 999);
      result = result.filter(function (r) { return r._sortDate !== null && dTo !== null && r._sortDate <= dTo; });
    }
    result.forEach(function (r) { delete r._sortDate; });

    return successResponse_(result);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

function getVerificationDetail(transactionId) {
  try {
    var verifRows = readSheetAsObjects_(CONFIG.SHEETS.VERIFICATION);
    var trxRows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
    var masterRows = readSheetAsObjects_(CONFIG.SHEETS.MASTER_PART); // sesuaikan nama sheet master-mu

    var v = verifRows.filter(function (r) { return r['TransactionID'] === transactionId; })[0];
    var t = trxRows.filter(function (r) { return r['TransactionID'] === transactionId; })[0];
    if (!v || !t) return errorResponse_('Data verifikasi/transaksi tidak ditemukan');

    var m = masterRows.filter(function (r) {
      return r['Part No'] === t['Part Number'] && r['Bin Name'] === t['Bin'];
    })[0] || {};

    return successResponse_({ verification: v, transaction: t, master: m });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

function verifyItem(payload) {
  try {
    var sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEETS.VERIFICATION);
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var colIdx = {};
    headers.forEach(function (h, i) { colIdx[h] = i; });

    for (var i = 1; i < data.length; i++) {
      if (data[i][colIdx['TransactionID']] === payload.transactionId) {
        sheet.getRange(i + 1, colIdx['Verified Qty'] + 1).setValue(payload.verifiedQty);
        sheet.getRange(i + 1, colIdx['Justification'] + 1).setValue(payload.justification);
        sheet.getRange(i + 1, colIdx['Comment'] + 1).setValue(payload.comment);
        sheet.getRange(i + 1, colIdx['Verified By'] + 1).setValue(payload.verifiedBy);
        sheet.getRange(i + 1, colIdx['Verified Date'] + 1).setValue(new Date());
        sheet.getRange(i + 1, colIdx['Status'] + 1).setValue('Verified');
        return successResponse_({ transactionId: payload.transactionId });
      }
    }
    return errorResponse_('Baris verifikasi tidak ditemukan');
  } catch (e) {
    return errorResponse_(e.message);
  }
}