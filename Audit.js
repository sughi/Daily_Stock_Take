/**
 * Audit.gs
 * Semua fungsi terkait pencatatan aktivitas (Audit Log).
 */

/**
 * Catat satu aktivitas ke sheet AUDIT_LOG
 * @param {string} user - nama user yang melakukan aksi
 * @param {string} action - jenis aksi, contoh: 'Upload Master', 'Stock Take', dst
 * @param {string} detail - detail tambahan (misal: nomor part, jumlah, dsb)
 * @param {string} device - info device dari client (opsional)
 */
function logAudit_(user, action, detail, device) {
  var now = new Date();
  appendRowObject_(CONFIG.SHEETS.AUDIT_LOG, {
    'Date': formatDate_(now),
    'Time': formatTime_(now),
    'User': user || 'unknown',
    'Action': action || '',
    'Detail': detail || '',
    'Device': device || ''
  });
}

/**
 * Ambil audit log dengan filter opsional (dipakai halaman History)
 * filters: { dateFrom, dateTo, user, action }
 *
 * CATATAN PERBAIKAN (bug "Invalid argument" / crash saat filter tanggal):
 * Sebelumnya kode ini langsung membandingkan hasil parseDateSafe_(...) dengan
 * new Date(filters.dateFrom) tanpa mengecek dulu apakah baris tsb punya tanggal
 * yang valid. Kalau ada baris dengan kolom Date kosong/rusak, perbandingan bisa
 * meledak atau memberi hasil yang salah. Sekarang: parseDateSafe_ mengembalikan
 * `null` untuk data yang tidak valid (lihat Utils.gs), dan di sini baris dengan
 * tanggal null otomatis DIKELUARKAN dari hasil filter tanggal (bukan bikin
 * seluruh request gagal).
 *
 * CATATAN PERBAIKAN LANJUTAN (bug data hari terakhir hilang saat filter dateTo):
 * dateFrom/dateTo SEKARANG di-parse pakai parseDateSafe_ juga (bukan `new Date(...)`
 * mentah) - konsisten dengan tanggal baris yang dikunci jam 12:00 siang zona Makassar,
 * supaya hari terakhir yang dipilih tidak ikut terbuang dari hasil filter. Lihat
 * penjelasan lebih lengkap di getDetailReport (Report.gs).
 */
function getAuditLog(filters) {
  try {
    filters = filters || {};
    var rows = readSheetAsObjects_(CONFIG.SHEETS.AUDIT_LOG);

    // Filter User & Action
    if (filters.user) {
      rows = rows.filter(function (r) { return r['User'] === filters.user; });
    }
    if (filters.action) {
      rows = rows.filter(function (r) { return r['Action'] === filters.action; });
    }
    
    // Filter Tanggal dengan pengamanan terhadap null/undefined
    if (filters.dateFrom) {
      var dFrom = parseDateSafe_(filters.dateFrom);
      rows = rows.filter(function (r) {
        var d = resolveRowDate_(r, 'ID');
        return d !== null && dFrom !== null && d >= dFrom;
      });
    }
    if (filters.dateTo) {
      var dTo = parseDateSafe_(filters.dateTo);
      rows = rows.filter(function (r) {
        var d = resolveRowDate_(r, 'ID');
        return d !== null && dTo !== null && d <= dTo;
      });
    }

    rows.reverse();
    return successResponse_(rows.slice(0, 500));
  } catch (e) {
    Logger.log('Error di getAuditLog: ' + e.toString());
    return errorResponse_('Gagal memuat log: ' + e.message);
  }
}
