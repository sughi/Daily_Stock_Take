/**
 * AdminAccounts.gs  (FILE BARU)
 * Multi-akun Admin: login pakai username + password (dicek ke sheet ADMIN_USERS),
 * CRUD akun admin, ganti password per akun.
 *
 * MENGGANTIKAN sistem lama di Code.gs (1 password admin tunggal disimpan di sheet
 * SETTING key ADMIN_PASSWORD). Fungsi adminLogin() dan changeAdminPassword() yang
 * LAMA di Code.gs HARUS DIHAPUS (lihat Code.gs versi baru) - kalau tidak, Apps
 * Script akan punya 2 fungsi dengan nama sama di file berbeda, dan salah satunya
 * akan diam-diam menimpa yang lain tanpa peringatan apa pun.
 */

/**
 * Login admin dengan username + password, dicek ke sheet ADMIN_USERS.
 * Hanya akun berstatus "Active" yang bisa login.
 */
function adminLogin(username, password) {
  try {
    if (!username || !password) return errorResponse_('Username & password wajib diisi.');
    var rows = readSheetAsObjects_(CONFIG.SHEETS.ADMIN_USERS);
    var found = rows.filter(function (r) {
      return String(r['Username']).toLowerCase() === String(username).toLowerCase() && r['Status'] === 'Active';
    })[0];

    if (!found || String(found['Password']) !== String(password)) {
      return errorResponse_('Username atau password salah.');
    }

    logAudit_(found['Name'] || username, 'Admin Login', 'Login berhasil (username: ' + username + ')');
    return successResponse_({ adminId: found['AdminID'], username: found['Username'], name: found['Name'] || username });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ganti password akun admin yang SEDANG LOGIN (harus tahu password lama miliknya sendiri).
 */
function changeAdminPassword(username, oldPassword, newPassword) {
  try {
    if (!username) return errorResponse_('Sesi admin tidak valid, silakan login ulang.');
    if (!newPassword || String(newPassword).length < 4) return errorResponse_('Password baru minimal 4 karakter.');

    var found = findRowByColumnValue_(CONFIG.SHEETS.ADMIN_USERS, 'Username', username);
    if (!found) return errorResponse_('Akun admin tidak ditemukan.');

    var pwdColIdx = found.headers.indexOf('Password');
    if (String(found.rowValues[pwdColIdx]) !== String(oldPassword)) return errorResponse_('Password lama salah.');

    var sheet = getSheet_(CONFIG.SHEETS.ADMIN_USERS);
    sheet.getRange(found.rowIndex, pwdColIdx + 1).setValue(newPassword);

    logAudit_(username, 'Change Password', 'Password admin (' + username + ') diganti sendiri');
    return successResponse_(true);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ambil daftar akun admin (untuk menu Admin > Kelola Admin).
 * Password TIDAK PERNAH dikirim ke client, demi keamanan.
 */
function getAdminAccounts() {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.ADMIN_USERS);
    var safe = rows.map(function (r) {
      return {
        adminId: r['AdminID'],
        username: r['Username'],
        name: r['Name'],
        status: r['Status'],
        createdDate: r['Created Date']
      };
    });
    safe.reverse();
    return successResponse_(safe);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Tambah akun admin baru.
 * payload: { username, password, name, creatorUser }
 */
function addAdminAccount(payload) {
  try {
    if (!payload || !payload.username || !payload.password) return errorResponse_('Username & password wajib diisi.');
    if (String(payload.password).length < 4) return errorResponse_('Password minimal 4 karakter.');

    var existing = readSheetAsObjects_(CONFIG.SHEETS.ADMIN_USERS);
    var dup = existing.some(function (r) { return String(r['Username']).toLowerCase() === String(payload.username).toLowerCase(); });
    if (dup) return errorResponse_('Username sudah dipakai, pilih username lain.');

    var adminId = generateId_('ADM');
    appendRowObject_(CONFIG.SHEETS.ADMIN_USERS, {
      'AdminID': adminId,
      'Username': payload.username,
      'Password': payload.password,
      'Name': payload.name || payload.username,
      'Status': 'Active',
      'Created Date': formatDate_(new Date())
    });

    logAudit_(payload.creatorUser || 'admin', 'Add Admin Account', 'Username baru: ' + payload.username);
    return successResponse_({ adminId: adminId });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Update akun admin (nama, status aktif/nonaktif, opsional reset password oleh admin lain).
 * payload: { adminId, name, status, newPassword (optional), editorUser }
 * Ada proteksi: tidak boleh menonaktifkan admin AKTIF TERAKHIR (supaya tidak ada yang terkunci
 * total dari Web App).
 */
function updateAdminAccount(payload) {
  try {
    if (!payload || !payload.adminId) return errorResponse_('AdminID wajib ada.');
    var found = findRowByColumnValue_(CONFIG.SHEETS.ADMIN_USERS, 'AdminID', payload.adminId);
    if (!found) return errorResponse_('Akun admin tidak ditemukan.');

    var headers = found.headers;
    var statusColIdx = headers.indexOf('Status');
    var currentStatus = found.rowValues[statusColIdx];

    if (payload.status === 'Inactive' && currentStatus === 'Active') {
      var allRows = readSheetAsObjects_(CONFIG.SHEETS.ADMIN_USERS);
      var activeCount = allRows.filter(function (r) { return r['Status'] === 'Active'; }).length;
      if (activeCount <= 1) return errorResponse_('Tidak bisa menonaktifkan admin terakhir yang masih aktif.');
    }

    var sheet = getSheet_(CONFIG.SHEETS.ADMIN_USERS);
    var updates = { 'Name': payload.name, 'Status': payload.status };
    if (payload.newPassword) {
      if (String(payload.newPassword).length < 4) return errorResponse_('Password baru minimal 4 karakter.');
      updates['Password'] = payload.newPassword;
    }

    Object.keys(updates).forEach(function (key) {
      if (updates[key] === undefined || updates[key] === null || updates[key] === '') return;
      var colIndex = headers.indexOf(key);
      if (colIndex !== -1) sheet.getRange(found.rowIndex, colIndex + 1).setValue(updates[key]);
    });

    logAudit_(payload.editorUser || 'admin', 'Update Admin Account', 'AdminID: ' + payload.adminId);
    return successResponse_(true);
  } catch (e) {
    return errorResponse_(e.message);
  }
}
