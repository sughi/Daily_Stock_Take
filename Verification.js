/**
 * Verification.gs
 * Logic untuk menu Verification (proses item yang ada variance).
 */

/**
 * Ambil daftar item yang butuh verifikasi (Status = Pending secara default)
 * filters: { status, warehouse, dateFrom, dateTo }
 */
function getVerificationList(filters) {
  try {
    filters = filters || {};
    var verifRows = readSheetAsObjects_(CONFIG.SHEETS.VERIFICATION);
    var trxRows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);

    // index transaksi by TransactionID untuk join cepat
    var trxMap = {};
    trxRows.forEach(function (t) { trxMap[t['TransactionID']] = t; });

    var status = filters.status || 'Pending';
    var result = verifRows
      .filter(function (v) { return status === 'All' ? true : v['Status'] === status; })
      .map(function (v) {
        var trx = trxMap[v['TransactionID']] || {};
        var resolvedDate = resolveRowDate_(trx, 'TransactionID');
        return {
          transactionId: v['TransactionID'],
          partNo: v['Part Number'],
          description: trx['Description'] || '',
          warehouse: trx['Warehouse'] || '',
          date: resolvedDate ? dateCellToString_(resolvedDate) : (dateCellToString_(trx['Date']) || ''),
          systemQty: v['System Qty'],
          physicalQty: v['Physical Qty'],
          variance: v['Variance'],
          status: v['Status'],
          photoUrl: toEmbeddablePhotoUrl_(trx['Photo URL']),
          _sortDate: resolvedDate // dipakai internal utk filter tanggal, dibuang sebelum dikirim ke client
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
      result = result.filter(function (r) { return r._sortDate !== null && dFrom !== null && r._sortDate >= dFrom; });
    }
    if (filters.dateTo) {
      var dTo = parseDateSafe_(filters.dateTo);
      result = result.filter(function (r) { return r._sortDate !== null && dTo !== null && r._sortDate <= dTo; });
    }
    result.forEach(function (r) { delete r._sortDate; });

    return successResponse_(result);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ambil detail lengkap 1 item verifikasi + data "MORE" dari master part
 */
function getVerificationDetail(transactionId) {
  try {
    var verif = findRowByColumnValue_(CONFIG.SHEETS.VERIFICATION, 'TransactionID', transactionId);
    var trx = findRowByColumnValue_(CONFIG.SHEETS.STOCKTAKE, 'TransactionID', transactionId);
    if (!verif || !trx) return errorResponse_('Data transaksi tidak ditemukan.');

    var verifObj = {}, trxObj = {};
    verif.headers.forEach(function (h, i) { verifObj[h] = verif.rowValues[i]; });
    trx.headers.forEach(function (h, i) { trxObj[h] = trx.rowValues[i]; });

    var masterResp = getPartDetail(trxObj['Part Number']);
    var masterDetail = masterResp.success ? masterResp.data : {};
    trxObj['Photo URL'] = toEmbeddablePhotoUrl_(trxObj['Photo URL']);

    return successResponse_({
      verification: verifObj,
      transaction: trxObj,
      master: masterDetail
    });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Simpan hasil verifikasi (qty verifikasi, justification, comment, verified by, status)
 * payload: { transactionId, verifiedQty, justification, comment, verifiedBy }
 */
function verifyItem(payload) {
  try {
    if (!payload || !payload.transactionId) return errorResponse_('TransactionID wajib ada.');
    if (payload.verifiedQty === '' || payload.verifiedQty === null || payload.verifiedQty === undefined) {
      return errorResponse_('Qty Verifikasi wajib diisi.');
    }

    var found = findRowByColumnValue_(CONFIG.SHEETS.VERIFICATION, 'TransactionID', payload.transactionId);
    if (!found) return errorResponse_('Data verifikasi tidak ditemukan.');

    var sheet = getSheet_(CONFIG.SHEETS.VERIFICATION);
    var headers = found.headers;
    var now = new Date();
    var verifiedQty = toNumber_(payload.verifiedQty);

    var updates = {
      'Verified Qty': verifiedQty,
      'Justification': payload.justification || '',
      'Comment': payload.comment || '',
      'Verified By': payload.verifiedBy || '',
      'Verified Date': formatDate_(now) + ' ' + formatTime_(now),
      'Status': 'Verified'
    };

    Object.keys(updates).forEach(function (key) {
      var colIndex = headers.indexOf(key);
      if (colIndex !== -1) {
        sheet.getRange(found.rowIndex, colIndex + 1).setValue(updates[key]);
      }
    });

    // Update juga status & Physical Qty final di STOCKTAKE_TRANSACTION
    // (Verified Qty jadi acuan qty final kalau berbeda dari input awal operator)
    var trxFound = findRowByColumnValue_(CONFIG.SHEETS.STOCKTAKE, 'TransactionID', payload.transactionId);
    if (trxFound) {
      var trxSheet = getSheet_(CONFIG.SHEETS.STOCKTAKE);
      var statusCol = trxFound.headers.indexOf('Verification Status');
      if (statusCol !== -1) {
        trxSheet.getRange(trxFound.rowIndex, statusCol + 1).setValue('Verified');
      }
    }

    logAudit_(payload.verifiedBy, 'Verification', 'TransactionID: ' + payload.transactionId + ' | Verified Qty: ' + verifiedQty + ' | Justification: ' + payload.justification);

    return successResponse_({ transactionId: payload.transactionId });
  } catch (e) {
    return errorResponse_(e.message);
  }
}
