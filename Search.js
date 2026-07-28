/**
 * Search.gs
 * Mengelola cache MASTER_PART khusus untuk pencarian cepat, dan fungsi pencarian
 * yang dipanggil dari client.
 *
 * PENTING: cache HANYA menyimpan kolom yang dibutuhkan untuk search (bukan semua ~21
 * kolom master), supaya ukurannya tetap muat di bawah limit CacheService walau
 * master datanya puluhan ribu baris. Detail lengkap 1 part (getPartDetail) TIDAK
 * pakai cache sama sekali - langsung TextFinder ke sheet, jadi selalu akurat & cepat.
 */

var CACHE_META_KEY = 'MASTER_CACHE_META';
var CACHE_CHUNK_PREFIX = 'MASTER_CHUNK_';
var SEARCH_CACHE_FIELDS = ['Part No', 'Description', 'Bin Name', 'Warehouse ID', 'Stock On Hand', 'SOH Held at Bin'];

/**
 * Bangun ulang cache pencarian (versi ringkas/slim) dari sheet MASTER_PART.
 * Dipanggil otomatis setelah upload master selesai.
 * GAGAL-AMAN: kalau cache tetap gagal, fungsi ini TIDAK melempar error - cukup
 * return false, supaya search fallback baca langsung dari sheet.
 */
function rebuildMasterCache_() {
  var cache = CacheService.getScriptCache();
  try {
    var sheet = getSheet_(CONFIG.SHEETS.MASTER_PART);
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();

    // Hapus chunk lama dulu (ambil jumlah chunk sebelumnya dari meta jika ada)
    try {
      var oldMetaRaw = cache.get(CACHE_META_KEY);
      if (oldMetaRaw) {
        var oldMeta = JSON.parse(oldMetaRaw);
        var oldKeys = [];
        for (var i = 0; i < oldMeta.chunkCount; i++) oldKeys.push(CACHE_CHUNK_PREFIX + i);
        cache.removeAll(oldKeys);
      }
    } catch (e0) { /* abaikan, tidak fatal */ }

    if (lastRow < 2) {
      cache.put(CACHE_META_KEY, JSON.stringify({ chunkCount: 0, total: 0, headers: SEARCH_CACHE_FIELDS }), CONFIG.CACHE_EXPIRY_SECONDS);
      return true;
    }

    var allHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var fieldColIdx = SEARCH_CACHE_FIELDS.map(function (f) { return allHeaders.indexOf(f); });
    var allValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

    // Ambil hanya kolom yang dibutuhkan (slim) supaya ukuran cache kecil
    var slimValues = allValues.map(function (row) {
      return fieldColIdx.map(function (idx) { return idx !== -1 ? row[idx] : ''; });
    });

    var chunkSize = CONFIG.CACHE_CHUNK_SIZE;
    var chunkCount = Math.ceil(slimValues.length / chunkSize);
    var putObj = {};

    for (var c = 0; c < chunkCount; c++) {
      var chunkRows = slimValues.slice(c * chunkSize, (c + 1) * chunkSize);
      putObj[CACHE_CHUNK_PREFIX + c] = JSON.stringify(chunkRows);
    }
    cache.putAll(putObj, CONFIG.CACHE_EXPIRY_SECONDS);
    cache.put(CACHE_META_KEY, JSON.stringify({ chunkCount: chunkCount, total: slimValues.length, headers: SEARCH_CACHE_FIELDS }), CONFIG.CACHE_EXPIRY_SECONDS);
    return true;
  } catch (e) {
    // Cache gagal (data kebesaran, dsb) - biarkan getMasterDataCached_() fallback ke sheet langsung
    Logger.log('rebuildMasterCache_ gagal, fallback ke direct read: ' + e.message);
    try { cache.remove(CACHE_META_KEY); } catch (e2) {}
    return false;
  }
}

/**
 * Baca kolom search-relevan langsung dari sheet tanpa cache (fallback paling aman).
 */
function readMasterDirectFromSheet_() {
  var sheet = getSheet_(CONFIG.SHEETS.MASTER_PART);
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2) return { headers: SEARCH_CACHE_FIELDS, rows: [] };

  var allHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var fieldColIdx = SEARCH_CACHE_FIELDS.map(function (f) { return allHeaders.indexOf(f); });
  var allValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var slimValues = allValues.map(function (row) {
    return fieldColIdx.map(function (idx) { return idx !== -1 ? row[idx] : ''; });
  });
  return { headers: SEARCH_CACHE_FIELDS, rows: slimValues };
}

/**
 * Ambil seluruh data master dari cache. Jika cache kosong/expired/gagal, baca langsung dari sheet
 * (fallback otomatis, TIDAK PERNAH melempar error ke pemanggil).
 * Return: { headers: [...], rows: [[...], [...]] }
 */
function getMasterDataCached_() {
  try {
    var cache = CacheService.getScriptCache();
    var metaRaw = null;
    try { metaRaw = cache.get(CACHE_META_KEY); } catch (eGet) { metaRaw = null; }

    if (!metaRaw) {
      var built = rebuildMasterCache_();
      if (!built) return readMasterDirectFromSheet_(); // cache gagal total -> baca langsung
      try { metaRaw = cache.get(CACHE_META_KEY); } catch (eGet2) { metaRaw = null; }
      if (!metaRaw) return readMasterDirectFromSheet_();
    }

    var meta = JSON.parse(metaRaw);
    if (meta.chunkCount === 0) return { headers: meta.headers, rows: [] };

    var keys = [];
    for (var i = 0; i < meta.chunkCount; i++) keys.push(CACHE_CHUNK_PREFIX + i);
    var chunks = cache.getAll(keys);

    // Jika ada chunk yang hilang (expired sebagian), coba rebuild sekali; kalau tetap gagal, fallback langsung
    if (Object.keys(chunks).length < meta.chunkCount) {
      var rebuilt = rebuildMasterCache_();
      if (!rebuilt) return readMasterDirectFromSheet_();
      var metaRaw2 = null;
      try { metaRaw2 = cache.get(CACHE_META_KEY); } catch (e3) { metaRaw2 = null; }
      if (!metaRaw2) return readMasterDirectFromSheet_();
      var meta2 = JSON.parse(metaRaw2);
      var keys2 = [];
      for (var k = 0; k < meta2.chunkCount; k++) keys2.push(CACHE_CHUNK_PREFIX + k);
      var chunks2 = cache.getAll(keys2);
      if (Object.keys(chunks2).length < meta2.chunkCount) return readMasterDirectFromSheet_();
      var rows2 = [];
      for (var j2 = 0; j2 < meta2.chunkCount; j2++) rows2 = rows2.concat(JSON.parse(chunks2[CACHE_CHUNK_PREFIX + j2]));
      return { headers: meta2.headers, rows: rows2 };
    }

    var rows = [];
    for (var j = 0; j < meta.chunkCount; j++) {
      rows = rows.concat(JSON.parse(chunks[CACHE_CHUNK_PREFIX + j]));
    }
    return { headers: meta.headers, rows: rows };
  } catch (eAll) {
    // Apapun yang terjadi di cache, jangan sampai mematikan seluruh Dashboard/Search - fallback total.
    Logger.log('getMasterDataCached_ gagal total, fallback direct read: ' + eAll.message);
    return readMasterDirectFromSheet_();
  }
}

/**
 * Fungsi utama pencarian yang dipanggil dari client (Stock Taking search box).
 * @param {string} query - kata kunci pencarian
 * @param {string} type - 'part' | 'description' | 'bin' | 'all'
 * Return maksimal 30 hasil teratas agar UI tetap ringan & cepat.
 * PENTING: 1 Part No bisa punya BEBERAPA baris (1 baris = 1 kombinasi Part+Bin),
 * jadi search sengaja mengembalikan tiap kombinasi sebagai hasil terpisah -
 * supaya operator memilih bin yang benar-benar dia hadapi di lapangan.
 */
function searchMasterPart(query, type) {
  try {
    query = cleanString_(query).toLowerCase();
    if (!query) return successResponse_([]);

    var data = getMasterDataCached_();
    var headers = data.headers;
    var idxPart = headers.indexOf('Part No');
    var idxDesc = headers.indexOf('Description');
    var idxBin = headers.indexOf('Bin Name');

    var results = [];
    for (var i = 0; i < data.rows.length && results.length < 30; i++) {
      var row = data.rows[i];
      var partVal = String(row[idxPart] || '').toLowerCase();
      var descVal = String(row[idxDesc] || '').toLowerCase();
      var binVal = String(row[idxBin] || '').toLowerCase();

      var match = false;
      if (type === 'part') match = partVal.indexOf(query) !== -1;
      else if (type === 'description') match = descVal.indexOf(query) !== -1;
      else if (type === 'bin') match = binVal.indexOf(query) !== -1;
      else match = partVal.indexOf(query) !== -1 || descVal.indexOf(query) !== -1 || binVal.indexOf(query) !== -1;

      if (match) {
        var obj = {};
        headers.forEach(function (h, idx) { obj[h] = row[idx]; });
        results.push(obj);
      }
    }
    return successResponse_(results);
  } catch (e) {
    return errorResponse_(e.message);
  }
}

/**
 * Ambil detail 1 part berdasarkan Part No + (opsional) Bin Name.
 *
 * CATATAN PERBAIKAN PENTING (per-bin qty): sebelumnya fungsi ini cuma cari Part No
 * dengan matchEntireCell lalu ambil MATCH PERTAMA yang ketemu - kalau 1 Part No
 * ada di beberapa bin (kasus umum di gudang), System Qty yang tampil ke operator
 * bisa jadi kepunyaan BIN LAIN, bukan bin yang sedang dia hitung. Sekarang: kalau
 * parameter `bin` dikirim (dari hasil search yang sudah menunjukkan bin spesifik),
 * fungsi ini cari kombinasi Part No + Bin Name yang PERSIS cocok. Kalau bin tidak
 * dikirim atau tidak ketemu kombinasinya, fallback ke match Part No pertama
 * (perilaku lama, dipakai juga oleh pemanggil lain seperti getVerificationDetail
 * yang cuma butuh info umum part, bukan qty per-bin).
 *
 * TIDAK pakai cache/baca seluruh master (bisa 60rb+ baris, lambat/nyangkut).
 * Pakai TextFinder Google Sheets untuk lompat langsung ke baris yang cocok - cepat
 * walau data master sangat besar.
 */
function getPartDetail(partNo, bin) {
  try {
    if (!partNo) return errorResponse_('Part Number kosong.');
    var sheet = getSheet_(CONFIG.SHEETS.MASTER_PART);
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow < 2) return errorResponse_('Master Data masih kosong.');

    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    
    var partColIdx = headers.indexOf('Part No');
    if (partColIdx === -1) partColIdx = headers.indexOf('Part Number');

    // ✅ PERBAIKAN: Cek berbagai variasi nama kolom Bin
    var binColIdx = headers.indexOf('Bin Name');
    if (binColIdx === -1) binColIdx = headers.indexOf('Bin');
    if (binColIdx === -1) binColIdx = headers.indexOf('Primary Bin Location');

    if (partColIdx === -1) return errorResponse_('Kolom "Part No" tidak ditemukan di Master Data.');

    // Cari baris yang Part No nya cocok
    var searchRange = sheet.getRange(2, partColIdx + 1, lastRow - 1, 1);
    var finder = searchRange.createTextFinder(String(partNo)).matchEntireCell(true).matchCase(false);
    var matches = finder.findAll();

    if (!matches || matches.length === 0) return errorResponse_('Part tidak ditemukan di Master Data.');

    var chosenRow = null;

    // Jika parameter bin dikirim dan kolom bin ditemukan di Sheet
    if (bin !== undefined && bin !== null && binColIdx !== -1) {
      var targetBin = String(bin).trim().toLowerCase();
      for (var i = 0; i < matches.length; i++) {
        var rIdx = matches[i].getRow();
        var binVal = sheet.getRange(rIdx, binColIdx + 1).getValue();
        if (String(binVal).trim().toLowerCase() === targetBin) {
          chosenRow = rIdx;
          break; // Ketemu kombinasi Part + Bin yang cocok!
        }
      }
    }

    // Fallback jika bin tidak dikirim atau tidak cocok
    if (!chosenRow) chosenRow = matches[0].getRow();

    var rowValues = sheet.getRange(chosenRow, 1, 1, lastCol).getValues()[0];
    var obj = {};
    headers.forEach(function (h, idx) { obj[h] = rowValues[idx]; });
    
    return successResponse_(obj);
  } catch (e) {
    return errorResponse_('Gagal ambil detail part: ' + e.message);
  }
}

/**
 * Info ringkas master data untuk Dashboard (jumlah item, waktu upload terakhir).
 * Pakai getLastRow() langsung (instan) - tidak perlu baca/cache seluruh data.
 */
function getMasterInfo() {
  try {
    var sheet = getSheet_(CONFIG.SHEETS.MASTER_PART);
    var totalItems = Math.max(0, sheet.getLastRow() - 1);
    var lastUpload = getLastUploadInfo_();
    return successResponse_({
      totalItems: totalItems,
      lastUploadDate: lastUpload ? dateCellToString_(lastUpload['Upload Date']) : '-',
      lastUploadBy: lastUpload ? lastUpload['Uploaded By'] : '-'
    });
  } catch (e) {
    return errorResponse_(e.message);
  }
}

function getLastUploadInfo_() {
  var rows = readSheetAsObjects_(CONFIG.SHEETS.UPLOAD_HISTORY);
  if (rows.length === 0) return null;
  return rows[rows.length - 1];
}
