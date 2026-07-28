/**
 * StockTake.gs
 * Logic untuk proses Stock Taking (input hasil hitung fisik).
 */

/**
 * Cek apakah part sudah dihitung HARI INI di warehouse yang sama.
 * Dipakai untuk tampilkan badge "Already Stock Taken Today".
 */
function checkAlreadyCounted(partNo, warehouse) {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
    var today = formatDate_(new Date());

    var found = null;
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      if (r['Part Number'] === partNo && r['Warehouse'] === warehouse && dateCellToString_(r['Date']) === today) {
        found = r;
        break;
      }
    }

    if (found) {
      return successResponse_({
        alreadyCounted: true,
        user: found['User'],
        time: found['Time'],
        physicalQty: found['Physical Qty']
      });
    }
    return successResponse_({ alreadyCounted: false });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Simpan transaksi stock take.
 * payload: {
 *   user, partNo, description, warehouse, bin, systemQty, physicalQty,
 *   remark, photoBase64, recountReason (optional jika recount),
 *   randomAssignmentId (optional, diisi kalau transaksi ini berasal dari
 *     menu "Random Stock Take" - dipakai untuk menandai assignment tsb Done)
 * }
 */
function saveStockTake(payload) {
  try {
    if (!payload || !payload.partNo) return errorResponse_('Part Number wajib diisi.');
    if (payload.physicalQty === '' || payload.physicalQty === null || payload.physicalQty === undefined) {
      return errorResponse_('Physical Qty wajib diisi.');
    }

    var now = new Date();
    var systemQty = toNumber_(payload.systemQty);
    var physicalQty = toNumber_(payload.physicalQty);
    var variance = physicalQty - systemQty;
    // Unit Price dikirim dari client (sudah didapat client saat selectPart() ambil detail
    // master), dipakai untuk hitung nilai (Rupiah) dari variance ini untuk Report nilai inventory.
    var unitPrice = toNumber_(payload.unitPrice);
    var varianceValue = variance * unitPrice;

    var photoUrl = '';
    if (payload.photoBase64) {
      var fileName = payload.partNo + '_' + Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyyMMddHHmmss') + '.jpg';
      photoUrl = savePhotoToDrive_(payload.photoBase64, fileName, 'StockTake_Photos');
    }

    var transactionId = generateId_('TRX');
    var verificationStatus = variance === 0 ? 'Balanced' : 'Need Verification';

    appendRowObject_(CONFIG.SHEETS.STOCKTAKE, {
      'TransactionID': transactionId,
      'Date': formatDate_(now),
      'Time': formatTime_(now),
      'Week': getWeekNumber_(now),
      'Month': getMonthLabel_(now),
      'User': payload.user || 'unknown',
      'Part Number': payload.partNo,
      'Description': payload.description || '',
      'Warehouse': payload.warehouse || '',
      'Bin': payload.bin || '',
      'System Qty': systemQty,
      'Physical Qty': physicalQty,
      'Variance': variance,
      'Remark': payload.remark || '',
      'Photo URL': photoUrl,
      'Verification Status': verificationStatus,
      'Recount Reason': payload.recountReason || '',
      'Created Date': now,
      'Random Assignment ID': payload.randomAssignmentId || '',
      'Unit Price': unitPrice,
      'Variance Value': varianceValue
    });

    if (variance !== 0) {
      appendRowObject_(CONFIG.SHEETS.VERIFICATION, {
        'TransactionID': transactionId,
        'Part Number': payload.partNo,
        'System Qty': systemQty,
        'Physical Qty': physicalQty,
        'Variance': variance,
        'Justification': '',
        'Comment': '',
        'Verified By': '',
        'Verified Date': '',
        'Status': 'Pending'
      });
    }

    // Kalau transaksi ini berasal dari daftar Random Stock Take, tandai assignment-nya "Done"
    if (payload.randomAssignmentId) {
      try { markRandomAssignmentDone_(payload.randomAssignmentId); } catch (eRnd) {
        Logger.log('Gagal update status Random Assignment (tidak fatal): ' + eRnd.message);
      }
    }

    logAudit_(payload.user, 'Stock Take', 'Part: ' + payload.partNo + ' | Bin: ' + (payload.bin || '-') + ' | Qty: ' + physicalQty + ' | Variance: ' + variance);

    return successResponse_({ transactionId: transactionId, variance: variance, verificationStatus: verificationStatus });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ambil riwayat stock take untuk 1 Part Number (untuk halaman Part History)
 */
function getPartHistory(partNo) {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.STOCKTAKE);
    var result = rows.filter(function (r) { return r['Part Number'] === partNo; });
    result.reverse(); // terbaru dulu
    return successResponse_(result);
  } catch (e) {
    return errorResponse_(e.message);
  }
}
