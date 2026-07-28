/**
 * Utils.gs
 * Kumpulan fungsi helper/utility yang dipakai di seluruh project.
 */

/**
 * Generate ID unik. Format: PREFIX-YYYYMMDD-HHMMSS-RAND
 */
function generateId_(prefix) {
  var now = new Date();
  var ts = Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyyMMdd-HHmmss');
  var rand = Math.floor(Math.random() * 9000 + 1000);
  return prefix + '-' + ts + '-' + rand;
}

/**
 * Format tanggal ke string standar (dd/MM/yyyy)
 */
function formatDate_(date) {
  if (!date) return '';
  var parsed = parseDateSafe_(date);
  if (!parsed) return '';
  return Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'dd/MM/yyyy');
}

/**
 * Format jam (HH:mm:ss)
 */
function formatTime_(date) {
  if (!date) return '';
  var parsed = parseDateSafe_(date);
  if (!parsed) return '';
  return Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'HH:mm:ss');
}

/**
 * Ambil nomor minggu ISO dari sebuah tanggal (untuk field Week)
 */
function getWeekNumber_(date) {
  date = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  var dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  var yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  var weekNo = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
  return date.getUTCFullYear() + '-W' + (weekNo < 10 ? '0' + weekNo : weekNo);
}

/**
 * Ambil label bulan (yyyy-MM) dari tanggal
 */
function getMonthLabel_(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy-MM');
}

/**
 * Normalisasi nama header supaya bisa dibandingkan meski beda kapital,
 * spasi ekstra, tanda baca, dsb. Contoh: "SOH Held at Bin " -> "soh held at bin"
 */
function normalizeHeader_(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Ambil representasi tanggal (dd/MM/yyyy) dari sebuah cell dengan aman, baik cell
 * tersebut berupa STRING "dd/MM/yyyy" ATAU berupa object Date asli.
 * PENTING: Google Sheets kadang otomatis meng-convert string tanggal yang kita tulis
 * jadi tipe Date asli (auto-detect). Kalau ini tidak ditangani, semua perbandingan
 * tanggal (Dashboard, Daily Report, dsb) akan gagal cocok walau datanya ada.
 */
function dateCellToString_(dateVal) {
  if (!dateVal) return '';
  var parsed = parseDateSafe_(dateVal);
  if (!parsed) return '';
  return Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'dd/MM/yyyy');
}

/**
 * Parse nilai tanggal (biasanya string "dd/MM/yyyy" hasil dateCellToString_) jadi
 * object Date dengan AMAN. Mengembalikan `null` (bukan melempar exception, dan bukan
 * pura-pura valid dengan new Date(0)) kalau datanya kosong/rusak/format tidak dikenal,
 * supaya SEMUA pemanggil (Report.gs, Audit.gs, dsb) wajib cek eksplisit sebelum
 * dipakai untuk perbandingan >= / <=.
 *
 * CATATAN PERBAIKAN: sebelumnya fungsi ini ada 2 versi berbeda tersebar (satu di
 * Report.gs, kemudian ada draft tambahan yang taruh salinan lain di Utils.gs) -
 * itu BERBAHAYA di Apps Script karena kalau ada 2 fungsi dengan nama sama di file
 * berbeda, salah satunya akan diam-diam menimpa yang lain tanpa error apa pun
 * (tergantung urutan file, tidak konsisten). Sekarang HANYA ADA SATU definisi,
 * di sini. Jangan duplikasi fungsi ini di file lain.
 */
/**
 * Mengubah berbagai format tanggal (Date object, string dd/MM/yyyy, atau yyyy-MM-dd)
 * menjadi objek Date JavaScript secara aman tanpa menyebabkan crash.
 */
/**
 * Mengubah berbagai format tanggal (Date object, string dd/MM/yyyy, atau yyyy-MM-dd)
 * menjadi objek Date JavaScript secara aman dengan mematuhi Timezone Script (Asia/Makassar).
 */
/**
 * Mengubah berbagai format tanggal (Date object, string dd/MM/yyyy, atau yyyy-MM-dd)
 * menjadi objek Date JavaScript secara aman dengan mematuhi Timezone Script (Asia/Makassar).
 */
function parseDateSafe_(dateVal) {
  if (dateVal === null || dateVal === undefined || dateVal === '') return null;
  
  // Jika input dari Google Sheet sudah berupa Object Date asli
  if (dateVal instanceof Date) {
    return isNaN(dateVal.getTime()) ? null : dateVal;
  }
  
  var dateStr = String(dateVal).trim();
  var tz = Session.getScriptTimeZone();
  
  // 1. Deteksi Pola: dd/MM/yyyy atau dd-MM-yyyy (Umum di Google Sheets Indonesia)
  var matchIndo = dateStr.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (matchIndo) {
    var d = parseInt(matchIndo[1], 10);
    var m = parseInt(matchIndo[2], 10);
    var y = parseInt(matchIndo[3], 10);
    return createSafeDateWithTz_(y, m, d, tz);
  }
  
  // 2. Deteksi Pola: yyyy-MM-dd atau yyyy/MM/dd (Umum dari HTML Input Date)
  var matchIso = dateStr.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (matchIso) {
    var y = parseInt(matchIso[1], 10);
    var m = parseInt(matchIso[2], 10);
    var d = parseInt(matchIso[3], 10);
    return createSafeDateWithTz_(y, m, d, tz);
  }
  
  // Fallback terakhir jika polanya di luar dugaan
  var dFallback = new Date(dateVal);
  return isNaN(dFallback.getTime()) ? null : dFallback;
}

/**
 * Helper internal untuk mengunci tanggal agar pas dengan Zona Waktu Makassar tanpa distorsi jam
 */
function createSafeDateWithTz_(y, m, d, tz) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  try {
    var mmStr = m < 10 ? '0' + m : String(m);
    var ddStr = d < 10 ? '0' + d : String(d);
    
    // Setel jam ke 12:00 siang agar aman dari tarikan selisih zona waktu server Google
    var isoStr = y + '-' + mmStr + '-' + ddStr + 'T12:00:00'; 
    var formattedPattern = Utilities.formatDate(new Date(isoStr), tz, "yyyy-MM-dd'T'HH:mm:ss");
    var res = new Date(formattedPattern);
    return isNaN(res.getTime()) ? null : res;
  } catch(e) {
    return null;
  }
}
/**
 * Format kolom tanggal Master Data (Last Receipt, Last Issued, dst) jadi pendek
 * (dd/MM/yyyy). Kalau nilainya berupa Date object (biasa terjadi kalau Google Sheets
 * auto-convert cell Excel yang mengandung tanggal), JANGAN pernah pakai String(dateObj)
 * langsung - itu menghasilkan format sangat panjang, contoh: "Tue Jul 09 2024 15:00:00
 * GMT+0800 (Waktu Indonesia Bagian Tengah)". Kalau nilainya sudah teks tanggal biasa,
 * coba parse dulu lalu format ulang supaya konsisten pendek juga.
 */
function formatMasterDateShort_(val) {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'dd/MM/yyyy');
  }
  var parsed = parseDateSafe_(val);
  if (parsed) return Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'dd/MM/yyyy');
  return cleanString_(val); // bukan tanggal yang dikenali - simpan apa adanya
}

function cleanString_(val) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim();
}

/**
 * Parse angka dengan aman, kembalikan 0 jika bukan angka valid.
 *
 * PERBAIKAN BUG NILAI SALAH 1000x (mis. "2.488.524.566,66" harusnya "2.488.524"):
 * Sebelumnya fungsi ini SELALU mengasumsikan format internasional (koma = pemisah ribuan,
 * titik = desimal) dengan cara membuang semua koma. Kalau sumber datanya (misal kolom
 * Unit Price dari file Excel DH17S) ternyata memakai format INDONESIA (titik = pemisah
 * ribuan, koma = desimal, contoh: "2.488.524,66"), pembuangan koma tanpa mengenali pola
 * ini bisa membuat parseFloat salah baca (berhenti di titik kedua) dan menghasilkan angka
 * yang jauh meleset. Sekarang fungsi ini MENDETEKSI OTOMATIS formatnya (lihat simbol mana -
 * koma atau titik - yang posisinya PALING KANAN dalam teks, itu dianggap desimal) sebelum
 * di-parse, jadi kedua format didukung dengan benar.
 */
function toNumber_(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;

  var s = String(val).trim();
  if (s === '') return 0;

  var lastComma = s.lastIndexOf(',');
  var lastDot = s.lastIndexOf('.');

  if (lastComma !== -1 && lastComma > lastDot) {
    // Format Indonesia/Eropa: "2.488.524,66" -> titik = ribuan (buang), koma = desimal (jadi titik)
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    // Format internasional/default: "2,488,524.66" -> koma = ribuan (buang saja)
    s = s.replace(/,/g, '');
  }

  var n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

/**
 * Tentukan System Qty yang benar untuk 1 baris Master Part.
 *
 * CATATAN PERBAIKAN: sebelumnya fungsi ini sempat memprioritaskan kolom "SOH Held at Bin"
 * dengan asumsi itu angka qty per-lokasi. Ternyata di data Ellipse Anda kolom itu isinya
 * FLAG "Y"/"N" (indikator ada/tidaknya stock di bin tsb), BUKAN angka qty - itu sebabnya
 * System Qty sempat kepancet tampil "N" di form Stock Take. Sekarang System Qty SELALU
 * diambil dari "Stock On Hand", yang sudah otomatis per-bin karena 1 baris Master Data =
 * 1 kombinasi Part No + Bin (lihat cleanMasterData_ di Upload.gs, dedupe by Part No+Bin).
 */
function resolveSystemQty_(masterRowObj) {
  return masterRowObj['Stock On Hand'];
}

/**
 * Ambil tanggal 1 baris transaksi/laporan dengan AMAN, untuk keperluan FILTER (bukan tampilan).
 * PRIORITAS: kolom "Date" yang tersimpan (kalau valid via parseDateSafe_). FALLBACK: tanggal
 * yang TERTANAM di ID/TransactionID (format "PREFIX-YYYYMMDD-HHMMSS-xxxx", dibuat oleh
 * generateId_() saat baris itu pertama kali disimpan) - ini PASTI benar karena berasal
 * langsung dari server, kebal dari masalah Google Sheets salah-convert locale yang bisa
 * merusak kolom Date (lihat riwayat bug repairDatesUsingId_/repairAllDates di Database.gs).
 *
 * PENTING - inilah perbaikan untuk kasus "filter tanggal Report Detail belum jalan": kalau
 * kolom Date di sebagian baris rusak/kosong (dan admin belum sempat jalankan repairAllDates()
 * secara manual), filter tanggal SEBELUMNYA akan langsung membuang baris itu (karena
 * parseDateSafe_ kembalikan null). Sekarang filter otomatis fallback ke tanggal dari ID
 * dulu sebelum baris itu dianggap "tidak punya tanggal valid".
 */
function resolveRowDate_(row, idFieldName) {
  var d = parseDateSafe_(row['Date']);
  if (d !== null) return d;

  var idVal = row[idFieldName || 'TransactionID'];
  if (!idVal) return null;
  var match = String(idVal).match(/-(\d{4})(\d{2})(\d{2})-/);
  if (!match) return null;
  return createSafeDateWithTz_(parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3], 10), Session.getScriptTimeZone());
}

/**
 * Ambil Unit Price sebuah part dari Master Data (kolom "Unit Price", opsional -
 * hanya terisi kalau file DH17S yang diupload punya kolom harga). Kembalikan 0
 * kalau tidak ada/tidak valid, supaya perhitungan nilai inventory tetap aman
 * (tidak pernah NaN) walau harga belum tersedia untuk sebagian part.
 */
function resolveUnitPrice_(masterRowObj) {
  if (!masterRowObj) return 0;
  return toNumber_(masterRowObj['Unit Price']);
}

/**
 * Ambil informasi user aktif (untuk audit log) - email jika tersedia
 */
function getActiveUserEmail_() {
  try {
    var email = Session.getActiveUser().getEmail();
    return email || 'unknown';
  } catch (e) {
    return 'unknown';
  }
}

/**
 * Wrapper response sukses/error yang konsisten untuk dikirim ke client
 */
function successResponse_(data) {
  if (data === null || data === undefined) {
    return { success: true, data: null };
  }

  var tz = Session.getScriptTimeZone();

  var cleanStringified = JSON.stringify(data, function(key, value) {
    // 1. Tangani nilai Infinity atau NaN
    if (typeof value === 'number' && !isFinite(value)) {
      return 0;
    }
    
    // 2. Ambil nilai asli dari object induk sebelum ter-serialize
    var originalValue = this[key];
    
    // Cek apakah data tersebut merupakan Objek Date asli
    if (originalValue instanceof Date) {
      // Jika tahunnya 1899 atau 1900, berarti ini adalah kolom "JAM MURNI" dari Google Sheet
      if (originalValue.getFullYear() <= 1900) {
        return Utilities.formatDate(originalValue, tz, "HH:mm:ss");
      }
      // Jika tahun normal, format menjadi tanggal standar Indonesia
      return Utilities.formatDate(originalValue, tz, "dd/MM/yyyy");
    }
    
    // 3. Antisipasi cadangan jika Google Apps Script terlanjur mengubahnya jadi string ISO (ada huruf Z)
    if (typeof value === 'string' && value.indexOf('T') !== -1 && value.indexOf('Z') !== -1) {
      var dMatch = new Date(value);
      if (!isNaN(dMatch.getTime())) {
        if (dMatch.getFullYear() <= 1900) {
          return Utilities.formatDate(dMatch, tz, "HH:mm:ss");
        }
        return Utilities.formatDate(dMatch, tz, "dd/MM/yyyy");
      }
    }
    
    return value;
  });

  return { success: true, data: JSON.parse(cleanStringified) };
}

/**
 * Simpan foto (base64) ke folder Google Drive khusus, return URL publik (view link)
 * folderName: nama folder di dalam folder root aplikasi
 */
function savePhotoToDrive_(base64Data, fileName, folderName) {
  if (!base64Data) return '';
  var contentType = base64Data.substring(base64Data.indexOf(':') + 1, base64Data.indexOf(';'));
  var bytes = Utilities.base64Decode(base64Data.split(',')[1]);
  var blob = Utilities.newBlob(bytes, contentType, fileName);

  var folder = getOrCreateFolder_(folderName || 'StockTake_Photos');
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  // PERBAIKAN FOTO TIDAK TAMPIL: format lama "uc?export=view&id=" TIDAK SELALU bisa
  // langsung dirender di tag <img> (Google kadang menampilkan halaman konfirmasi/redirect,
  // bukan gambar mentah, terutama saat diakses dari dalam iframe sandbox Apps Script Web App).
  // Format "thumbnail?id=...&sz=" adalah endpoint resmi Google untuk EMBED gambar dan jauh
  // lebih konsisten. sz=w1000 = lebar maksimal 1000px (cukup untuk preview di modal/report).
  return 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1000';
}

/**
 * Normalisasi URL foto sebelum dikirim ke client, supaya SELALU pakai format
 * "thumbnail?id=" yang reliable - termasuk untuk foto LAMA yang tersimpan dengan
 * format lain ("uc?export=view&id=...", "open?id=...", dst). Cukup ambil Drive File ID
 * dari URL apapun formatnya, lalu bangun ulang URL-nya. Aman dipanggil berkali-kali
 * (kalau sudah format thumbnail, hasilnya sama saja).
 */
function toEmbeddablePhotoUrl_(url) {
  if (!url) return '';
  var match = String(url).match(/[-\w]{25,}/); // pola Drive File ID (huruf/angka/-/_ minimal 25 karakter)
  if (!match) return url; // bukan URL Drive yang dikenali, kembalikan apa adanya
  return 'https://drive.google.com/thumbnail?id=' + match[0] + '&sz=w1000';
}

/**
 * Ambil atau buat folder di root Drive dengan nama tertentu
 */
function getOrCreateFolder_(folderName) {
  var folders = DriveApp.getFoldersByName(folderName);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(folderName);
}

/**
 * Hitung selisih hari (dipakai laporan)
 */
function isSameDay_(d1, d2) {
  return d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate();
}

/**
 * Wrapper response error yang konsisten untuk dikirim ke client
 */
function errorResponse_(message) {
  return { 
    success: false, 
    message: String(message) 
  };
}