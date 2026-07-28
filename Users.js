/**
 * Users.gs
 * CRUD untuk User Management (dikelola Admin).
 * User biasa tidak login pakai password - operator memilih namanya dari daftar
 * yang didaftarkan admin di sini, lalu tersimpan di localStorage browser mereka.
 */

/**
 * Ambil semua user (dipakai di halaman Admin > User Management)
 */
function getAllUsers() {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.USERS);
    rows.reverse();
    return successResponse_(rows);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ambil user yang berstatus Active saja (dipakai untuk dropdown Onboarding)
 */
function getActiveUsers() {
  try {
    var rows = readSheetAsObjects_(CONFIG.SHEETS.USERS);
    var active = rows.filter(function (r) { return r['Status'] === 'Active'; });
    return successResponse_(active.map(function (r) {
      return { userId: r['UserID'], name: r['Name'], warehouse: r['Warehouse'], role: r['Role'] };
    }));
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Tambah user baru
 * payload: { name, warehouse, role, adminUser }
 */
function addUser(payload) {
  try {
    if (!payload || !payload.name) return errorResponse_('Nama user wajib diisi.');

    var existing = readSheetAsObjects_(CONFIG.SHEETS.USERS);
    var dup = existing.some(function (r) {
      return String(r['Name']).toLowerCase() === String(payload.name).toLowerCase() && r['Warehouse'] === payload.warehouse;
    });
    if (dup) return errorResponse_('User dengan nama & warehouse yang sama sudah terdaftar.');

    var userId = generateId_('USR');
    appendRowObject_(CONFIG.SHEETS.USERS, {
      'UserID': userId,
      'Name': payload.name,
      'Warehouse': payload.warehouse || '',
      'Role': payload.role || 'Operator',
      'Status': 'Active',
      'Created Date': formatDate_(new Date())
    });

    logAudit_(payload.adminUser || 'admin', 'Add User', 'Nama: ' + payload.name + ' | Warehouse: ' + payload.warehouse);
    return successResponse_({ userId: userId });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Update data user (nama, warehouse, role, status)
 * payload: { userId, name, warehouse, role, status, adminUser }
 */
function updateUser(payload) {
  try {
    if (!payload || !payload.userId) return errorResponse_('UserID wajib ada.');

    var found = findRowByColumnValue_(CONFIG.SHEETS.USERS, 'UserID', payload.userId);
    if (!found) return errorResponse_('User tidak ditemukan.');

    var sheet = getSheet_(CONFIG.SHEETS.USERS);
    var headers = found.headers;
    var updates = {
      'Name': payload.name,
      'Warehouse': payload.warehouse,
      'Role': payload.role,
      'Status': payload.status
    };

    Object.keys(updates).forEach(function (key) {
      if (updates[key] === undefined || updates[key] === null) return;
      var colIndex = headers.indexOf(key);
      if (colIndex !== -1) sheet.getRange(found.rowIndex, colIndex + 1).setValue(updates[key]);
    });

    logAudit_(payload.adminUser || 'admin', 'Update User', 'UserID: ' + payload.userId);
    return successResponse_(true);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Hapus user secara permanen dari sheet USERS
 */
function deleteUser(userId, adminUser) {
  try {
    var found = findRowByColumnValue_(CONFIG.SHEETS.USERS, 'UserID', userId);
    if (!found) return errorResponse_('User tidak ditemukan.');

    var sheet = getSheet_(CONFIG.SHEETS.USERS);
    sheet.deleteRow(found.rowIndex);

    logAudit_(adminUser || 'admin', 'Delete User', 'UserID: ' + userId);
    return successResponse_(true);
  } catch (e) {
    return errorResponse_(e.message);
  }
}
