    /**
 * DATA SERVICE & AUTH SERVICE - DESA GONDANG WINANGUN
 * Terhubung penuh ke Supabase:
 *  - Login petugas lewat Supabase Auth (tidak ada kata sandi di kode)
 *  - Pengunjung umum hanya membaca VIEW yang sudah disensor di server
 *  - Admin / Kadus membaca & menulis tabel asli, dibatasi RLS per dusun
 * Supabase adalah satu-satunya tempat penyimpanan data.
 */

const SUPABASE_CONFIG = {
    url: 'https://ktqtxtjjghvpyrlxclwp.supabase.co',
    key: 'sb_publishable_RXYccBhx7piFKdpWXxpDgg_5ZM24L-m'
};

const DAFTAR_DUSUN = [
    "GANDU", "CARIKAN", "KLURAK", "GAMBLOK",
    "KEJAWAN", "PANCAS", "KEDAWUNG", "KALIGALANG", "KARANGREJO"
];

// Akun petugas dibuat di Supabase (Authentication > Users) dengan format email ini.
const EMAIL_ADMIN = 'admin@gowin.desa';
const emailKadus = dusun => `kadus.${String(dusun || '').trim().toLowerCase()}@gowin.desa`;

// Kolom yang boleh dikirim ke tabel Penduduk
const KOLOM_PENDUDUK = [
    'nik', 'no_kk', 'nama', 'dusun', 'rt', 'jumlah_jiwa', 'kepemilikan_rumah',
    'kamar_mandi', 'penggunaan_air', 'atap', 'dinding', 'lantai',
    'pendidikan', 'status_kemiskinan', 'bantuan_sosial'
];

// ---------- KLIEN SUPABASE ----------
let _supabaseClient = null;
try {
    if (typeof supabase !== 'undefined' && supabase.createClient) {
        _supabaseClient = supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.key);
    }
} catch (e) {
    console.warn("Supabase tidak dapat diinisialisasi:", e);
}

function _pilihKolom(obj, daftar) {
    const out = {};
    daftar.forEach(k => { if (obj && obj[k] !== undefined) out[k] = obj[k]; });
    return out;
}

function _cekError(res, pesan) {
    if (res && res.error) {
        console.error(pesan, res.error);
        throw new Error(`${pesan}: ${res.error.message || 'terjadi kesalahan'}`);
    }
    return res ? res.data : null;
}

function _wajibTersambung() {
    if (!_supabaseClient) throw new Error("Tidak tersambung ke database. Periksa koneksi internet lalu muat ulang halaman.");
}

// 1. SISTEM OTORISASI (AUTH SERVICE)
const AuthService = {
    ready: null,   // diisi di bawah; await AuthService.ready sebelum membaca data

    getRole() { return localStorage.getItem('gowin_user_role') || 'tamu'; },
    getDusun() { return localStorage.getItem('gowin_user_dusun') || ''; },
    isLoggedIn() { return this.getRole() !== 'tamu'; },
    isAdmin() { return this.getRole() === 'admin'; },

    isKadus(dusun = '') {
        if (this.getRole() !== 'kadus') return false;
        if (!dusun) return true;
        return this.getDusun().toUpperCase() === String(dusun).toUpperCase();
    },

    // Hanya untuk mengatur tampilan. Keamanan sebenarnya dijaga RLS di server.
    canManage(dusun = '') {
        if (this.isAdmin()) return true;
        if (!dusun) return this.isKadus();
        return this.isKadus(dusun);
    },

    _simpanPeran(role, dusun) {
        localStorage.setItem('gowin_user_role', role);
        localStorage.setItem('gowin_user_dusun', dusun || '');
    },
    _hapusPeran() {
        localStorage.removeItem('gowin_user_role');
        localStorage.removeItem('gowin_user_dusun');
    },

    // Memulihkan sesi dan memuat peran dari tabel "petugas"
    async _init() {
        if (!_supabaseClient) { this._hapusPeran(); return; }
        try {
            const { data: { session } } = await _supabaseClient.auth.getSession();
            if (!session) { this._hapusPeran(); return; }
            const { data, error } = await _supabaseClient
                .from('petugas').select('role,dusun').eq('user_id', session.user.id).maybeSingle();
            if (error) throw error;
            if (!data) { this._hapusPeran(); await _supabaseClient.auth.signOut(); return; }
            this._simpanPeran(data.role, data.role === 'admin' ? 'SEMUA' : String(data.dusun || '').toUpperCase());
        } catch (e) {
            console.warn("Gagal memeriksa sesi petugas:", e);
        }
    },

    async _login(email, password) {
        if (!_supabaseClient) return { success: false, message: 'Tidak tersambung ke server. Periksa internet Anda.' };
        const { error } = await _supabaseClient.auth.signInWithPassword({ email, password: String(password || '') });
        if (error) return { success: false, message: 'Kata sandi tidak tepat atau akun belum dibuat.' };
        await this._init();
        if (!this.isLoggedIn()) {
            return { success: false, message: 'Akun ini belum terdaftar sebagai petugas desa.' };
        }
        return { success: true, role: this.getRole(), dusun: this.getDusun() };
    },

    async loginAdmin(password) {
        const res = await this._login(EMAIL_ADMIN, password);
        if (res.success && res.role !== 'admin') {
            await this.logout();
            return { success: false, message: 'Akun ini bukan Admin.' };
        }
        return res;
    },

    async loginKadus(dusun, password) {
        const d = String(dusun || '').trim().toUpperCase();
        const res = await this._login(emailKadus(d), password);
        if (res.success && !(res.role === 'kadus' && res.dusun === d)) {
            await this.logout();
            return { success: false, message: `Akun ini bukan Kadus Dusun ${d}.` };
        }
        return res;
    },

    async logout() {
        try { if (_supabaseClient) await _supabaseClient.auth.signOut(); } catch (e) {}
        this._hapusPeran();
    },

    // Verifikasi No. KK / NIK oleh warga. Dicek di server, data asli tidak dikirim ke browser.
    async verifikasiKK(warga, inputNoKK = '') {
        if (!warga) return false;
        if (this.canManage(warga.dusun)) return true;
        const bersih = String(inputNoKK || '').replace(/[^0-9]/g, '');
        if (!bersih) return false;
        try {
            _wajibTersambung();
            const { data, error } = await _supabaseClient.rpc('verifikasi_kk', { p_id: warga.id, p_no: bersih });
            if (error) throw error;
            return data === true;
        } catch (e) {
            console.error("Verifikasi KK gagal:", e);
            return false;
        }
    }
};
AuthService.ready = AuthService._init();

// 2. PENYEDIA DATA (DATA SERVICE)
const DataService = {
    sumber: 'supabase',   // berubah menjadi 'error' bila Supabase tidak dapat dihubungi
    galat: '',

    // Membaca seluruh baris (melewati batas 1000 baris per permintaan)
    async _ambilSemua(namaTabel, urut = 'id') {
        const semua = [];
        for (let dari = 0; ; dari += 1000) {
            const res = await _supabaseClient.from(namaTabel).select('*').order(urut, { ascending: true }).range(dari, dari + 999);
            const data = _cekError(res, `Gagal membaca ${namaTabel}`) || [];
            semua.push(...data);
            if (data.length < 1000) break;
        }
        return semua;
    },

    // Tamu membaca view tersensor; petugas membaca tabel asli (dibatasi RLS) lalu digabung
    async _bacaTerlindungi(viewPublik, tabelAsli) {
        await AuthService.ready;
        let rows = await this._ambilSemua(viewPublik);
        if (AuthService.isLoggedIn()) {
            const asli = await this._ambilSemua(tabelAsli);
            const peta = new Map(asli.map(r => [String(r.id), r]));
            rows = rows.map(r => peta.get(String(r.id)) || r);
        }
        return rows;
    },

    // ---------- PENDUDUK ----------
    async getPenduduk() {
        try {
            _wajibTersambung();
            const rows = await this._bacaTerlindungi('penduduk_publik', 'Penduduk');
            this.sumber = 'supabase';
            this.galat = '';
            return rows;
        } catch (e) {
            console.error("Gagal membaca data penduduk:", e);
            this.sumber = 'error';
            this.galat = e.message || String(e);
            return [];
        }
    },

    async simpanPenduduk(dataBaru) {
        if (!AuthService.canManage(dataBaru.dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kepala Dusun untuk menambah data warga!");
        }
        _wajibTersambung();
        const baris = _pilihKolom({ ...dataBaru, no_kk: dataBaru.no_kk || dataBaru.nik }, KOLOM_PENDUDUK);
        const res = await _supabaseClient.from('Penduduk').insert([baris]).select().single();
        if (res.error && /duplicate|unique/i.test(res.error.message || '')) {
            throw new Error("NIK / No. KK tersebut sudah terdaftar.");
        }
        return _cekError(res, 'Gagal menyimpan data warga');
    },

    async updatePenduduk(id, updateFields, dusun = '') {
        if (!AuthService.canManage(dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kepala Dusun untuk mengubah data warga!");
        }
        _wajibTersambung();
        const res = await _supabaseClient.from('Penduduk').update(_pilihKolom(updateFields, KOLOM_PENDUDUK)).eq('id', id).select();
        return _cekError(res, 'Gagal mengubah data warga');
    },

    async hapusPenduduk(id, dusun = '') {
        if (!AuthService.canManage(dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kepala Dusun untuk menghapus data!");
        }
        _wajibTersambung();
        _cekError(await _supabaseClient.from('Penduduk').delete().eq('id', id), 'Gagal menghapus data warga');
        await _supabaseClient.from('foto_warga').delete().eq('penduduk_id', id);
        return true;
    },

    // Daftar KK (kepala keluarga) di satu dusun, untuk dihubungkan dengan data kelahiran/kematian
    async getKKDusun(dusun) {
        const semua = await this.getPenduduk();
        const d = String(dusun || '').trim().toUpperCase();
        return semua.filter(k => String(k.dusun || '').trim().toUpperCase() === d);
    },

    // Pencarian warga untuk PUBLIK. Pencocokan nama asli dilakukan di server (fungsi cari_warga),
    // hasil yang dikembalikan tetap data tersensor dari view publik.
    async cariWargaPublik(kata) {
        const q = String(kata || '').trim();
        if (q.length < 3) return [];
        try {
            _wajibTersambung();
            await AuthService.ready;
            // Petugas sudah membaca data asli, cukup disaring di sisi klien
            if (AuthService.isLoggedIn()) {
                const semua = await this.getPenduduk();
                const k = q.toLowerCase();
                return semua.filter(w => String(w.nama || '').toLowerCase().includes(k));
            }
            const r = await _supabaseClient.rpc('cari_warga', { p_nama: q });
            if (r.error) throw r.error;
            const ids = (r.data || []).map(x => x.id_cari);
            if (ids.length === 0) return [];
            const v = await _supabaseClient.from('penduduk_publik').select('*').in('id', ids);
            return _cekError(v, 'Gagal membaca hasil pencarian') || [];
        } catch (e) {
            console.error('Pencarian warga gagal:', e);
            return [];
        }
    },

    // Tambah / kurangi jumlah jiwa pada satu KK. Mengembalikan jumlah jiwa yang baru.
    async ubahJumlahJiwa(idKK, selisih, dusun = '') {
        if (!AuthService.canManage(dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kadus untuk mengubah jumlah penduduk!");
        }
        _wajibTersambung();
        const cek = _cekError(await _supabaseClient.from('Penduduk').select('jumlah_jiwa').eq('id', idKK).maybeSingle(), 'Gagal membaca data KK');
        if (!cek) throw new Error("Data KK tidak ditemukan di data penduduk.");
        const baru = Math.max(0, (parseInt(cek.jumlah_jiwa) || 0) + selisih);
        const data = _cekError(await _supabaseClient.from('Penduduk').update({ jumlah_jiwa: baru }).eq('id', idKK).select(), 'Gagal memperbarui jumlah jiwa');
        if (!data || data.length === 0) throw new Error("Jumlah jiwa tidak berubah. Anda tidak memiliki izin atau data KK sudah tidak ada.");
        return baru;
    },

    // ---------- KELAHIRAN ----------
    async getKelahiran() {
        try { return await this._bacaTerlindungi('kelahiran_publik', 'kelahiran'); }
        catch (e) { console.warn(e); return []; }
    },

    async simpanKelahiran(dataBaru) {
        if (!AuthService.canManage(dataBaru.dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kadus untuk mencatat kelahiran!");
        }
        _wajibTersambung();
        const { id, ...baris } = dataBaru;
        return _cekError(await _supabaseClient.from('kelahiran').insert([baris]).select().single(), 'Gagal menyimpan data kelahiran');
    },

    async updateKelahiran(id, fields, dusun = '') {
        const dusunCek = dusun || (fields && fields.dusun) || '';
        if (!AuthService.canManage(dusunCek)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kadus untuk mengubah data kelahiran!");
        }
        _wajibTersambung();
        const { id: _abaikan, ...baris } = fields;
        const data = _cekError(await _supabaseClient.from('kelahiran').update(baris).eq('id', id).select(), 'Gagal mengubah data kelahiran');
        if (!data || data.length === 0) throw new Error("Data tidak berubah. Anda tidak memiliki izin atau data sudah tidak ada.");
        return data;
    },

    async hapusKelahiran(id, dusun = '') {
        if (!AuthService.canManage(dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kadus untuk menghapus data kelahiran!");
        }
        _wajibTersambung();
        const data = _cekError(await _supabaseClient.from('kelahiran').delete().eq('id', id).select(), 'Gagal menghapus data kelahiran');
        if (!data || data.length === 0) throw new Error("Data tidak terhapus. Anda tidak memiliki izin atau data sudah tidak ada.");
        return true;
    },

    // ---------- KEMATIAN ----------
    async getKematian() {
        try { return await this._bacaTerlindungi('kematian_publik', 'Kematian'); }
        catch (e) { console.warn(e); return []; }
    },

    async simpanKematian(dataBaru) {
        if (!AuthService.canManage(dataBaru.dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kadus untuk mencatat kematian!");
        }
        _wajibTersambung();
        const { id, ...baris } = dataBaru;
        return _cekError(await _supabaseClient.from('Kematian').insert([baris]).select().single(), 'Gagal menyimpan data kematian');
    },

    async updateKematian(id, fields, dusun = '') {
        if (!AuthService.canManage(dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kadus untuk mengubah data kematian!");
        }
        _wajibTersambung();
        const { id: _abaikan, ...baris } = fields;
        return _cekError(await _supabaseClient.from('Kematian').update(baris).eq('id', id).select(), 'Gagal mengubah data kematian');
    },

    async hapusKematian(id, dusun = '') {
        if (!AuthService.canManage(dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kadus untuk menghapus data kematian!");
        }
        _wajibTersambung();
        const data = _cekError(await _supabaseClient.from('Kematian').delete().eq('id', id).select(), 'Gagal menghapus data kematian');
        if (!data || data.length === 0) throw new Error("Data tidak terhapus. Anda tidak memiliki izin atau data sudah tidak ada.");
        return true;
    },

    // ---------- PAMSIMAS (hanya petugas) ----------
    async getPamsimas() {
        await AuthService.ready;
        if (!_supabaseClient || !AuthService.isLoggedIn()) return [];
        try { return await this._ambilSemua('tagihan_pamsimas'); }
        catch (e) { console.warn(e); return []; }
    },

    async updatePamsimas(namaWarga, meteran, statusBayar, dusun = '', rt = '') {
        if (!AuthService.canManage(dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin untuk mengubah tagihan air!");
        }
        _wajibTersambung();
        const list = await this.getPamsimas();
        const nm = String(namaWarga).trim().toUpperCase();
        const ada = list.find(p => String(p.nama_warga || '').trim().toUpperCase() === nm
                                && String(p.dusun || '').toUpperCase() === String(dusun).toUpperCase());
        const isi = {};
        if (meteran !== undefined) isi.meteran = parseFloat(meteran) || 0;
        if (statusBayar !== undefined) isi.status_pembayaran = statusBayar;

        if (ada) {
            _cekError(await _supabaseClient.from('tagihan_pamsimas').update(isi).eq('id', ada.id), 'Gagal menyimpan tagihan air');
        } else {
            _cekError(await _supabaseClient.from('tagihan_pamsimas').insert([{
                nama_warga: namaWarga, dusun, rt,
                meteran: isi.meteran || 0,
                status_pembayaran: isi.status_pembayaran || 'Belum Lunas'
            }]), 'Gagal menyimpan tagihan air');
        }
        return await this.getPamsimas();
    },

    // ---------- IURAN SAMPAH ----------
    async getSampah() {
        try { return await this._bacaTerlindungi('iuran_sampah_publik', 'iuran_sampah'); }
        catch (e) { console.warn(e); return []; }
    },

    async updateSampah(namaWarga, bulan, statusBayar, dusun = '', rt = '') {
        if (!AuthService.canManage(dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin untuk mengubah status iuran sampah!");
        }
        _wajibTersambung();
        const list = await this.getSampah();
        const nm = String(namaWarga).trim().toUpperCase();
        const ada = list.find(s => String(s.nama_warga || '').trim().toUpperCase() === nm
                                && s.bulan === bulan
                                && String(s.dusun || '').toUpperCase() === String(dusun).toUpperCase());
        if (ada) {
            _cekError(await _supabaseClient.from('iuran_sampah').update({ status_pembayaran: statusBayar }).eq('id', ada.id), 'Gagal menyimpan iuran sampah');
        } else {
            _cekError(await _supabaseClient.from('iuran_sampah').insert([{
                nama_warga: namaWarga, bulan, dusun, rt, status_pembayaran: statusBayar
            }]), 'Gagal menyimpan iuran sampah');
        }
        return await this.getSampah();
    },

    // Versi cepat: tanpa membaca ulang seluruh tabel. Jika idAda diberikan -> update; jika tidak -> insert.
    async simpanStatusSampah(d, idAda = null) {
        if (!AuthService.canManage(d.dusun)) {
            throw new Error("Akses Ditolak: Anda harus login sebagai Admin atau Kadus untuk mengubah status iuran sampah!");
        }
        _wajibTersambung();
        if (idAda) {
            const rows = _cekError(await _supabaseClient.from('iuran_sampah')
                .update({ status_pembayaran: d.status_pembayaran }).eq('id', idAda).select(), 'Gagal menyimpan iuran sampah');
            if (!rows || rows.length === 0) throw new Error("Status tidak berubah. Anda tidak memiliki izin atau data sudah tidak ada.");
            return rows[0];
        }
        const res = await _supabaseClient.from('iuran_sampah').insert([{
            nama_warga: d.nama_warga, bulan: d.bulan, dusun: d.dusun, rt: d.rt, status_pembayaran: d.status_pembayaran
        }]).select();
        const rows = _cekError(res, 'Gagal menyimpan iuran sampah');
        return rows && rows[0] ? rows[0] : null;
    },

    // ---------- FOTO WARGA (hanya petugas) & PROFIL KADUS (publik) ----------
    async getFotoWarga() {
        await AuthService.ready;
        if (!_supabaseClient || !AuthService.isLoggedIn()) return {};
        try {
            const rows = await this._ambilSemua('foto_warga', 'penduduk_id');
            const peta = {};
            rows.forEach(r => { peta[String(r.penduduk_id)] = r.foto; });
            return peta;
        } catch (e) { console.warn(e); return {}; }
    },

    async simpanFotoWarga(warga, dataUrl) {
        if (!AuthService.canManage(warga.dusun)) throw new Error("Akses Ditolak: hanya petugas yang dapat mengubah foto.");
        _wajibTersambung();
        if (dataUrl) {
            _cekError(await _supabaseClient.from('foto_warga').upsert(
                { penduduk_id: warga.id, dusun: warga.dusun, foto: dataUrl, updated_at: new Date().toISOString() },
                { onConflict: 'penduduk_id' }), 'Gagal menyimpan foto');
        } else {
            _cekError(await _supabaseClient.from('foto_warga').delete().eq('penduduk_id', warga.id), 'Gagal menghapus foto');
        }
    },

    async getProfilKadus(dusun) {
        if (!_supabaseClient) return {};
        try {
            const { data } = await _supabaseClient.from('profil_kadus').select('*').eq('dusun', String(dusun).toUpperCase()).maybeSingle();
            return data || {};
        } catch (e) { return {}; }
    },

    async simpanProfilKadus(dusun, profil) {
        if (!AuthService.canManage(dusun)) throw new Error("Akses Ditolak: hanya Admin/Kadus dusun ini.");
        _wajibTersambung();
        _cekError(await _supabaseClient.from('profil_kadus').upsert(
            { dusun: String(dusun).toUpperCase(), nama: profil.nama || null, foto: profil.foto || null },
            { onConflict: 'dusun' }), 'Gagal menyimpan profil Kadus');
    },

    // ---------- PENGATURAN (mis. tarif iuran sampah) ----------
    // Disimpan di tabel "pengaturan" (kunci, nilai). Jika tabel belum ada, memakai cadangan localStorage.
    async getPengaturan(kunci, bawaan = null) {
        try {
            _wajibTersambung();
            const res = await _supabaseClient.from('pengaturan').select('nilai').eq('kunci', kunci).maybeSingle();
            if (res.error) throw res.error;
            if (res.data && res.data.nilai != null) {
                try { localStorage.setItem('pengaturan_' + kunci, res.data.nilai); } catch (e) {}
                return res.data.nilai;
            }
        } catch (e) { console.warn('Gagal membaca pengaturan:', e.message || e); }
        const lokal = localStorage.getItem('pengaturan_' + kunci);
        return lokal != null ? lokal : bawaan;
    },

    async simpanPengaturan(kunci, nilai) {
        if (!AuthService.isAdmin()) {
            throw new Error("Akses Ditolak: hanya Admin yang dapat mengubah pengaturan!");
        }
        _wajibTersambung();
        _cekError(await _supabaseClient.from('pengaturan').upsert(
            { kunci, nilai: String(nilai), updated_at: new Date().toISOString() },
            { onConflict: 'kunci' }), 'Gagal menyimpan pengaturan');
        try { localStorage.setItem('pengaturan_' + kunci, String(nilai)); } catch (e) {}
    },

    // Tarif air Pamsimas: disimpan di tabel pengaturan, di-cache ke localStorage agar hitungTarifPamsimas() tetap sinkron
    async muatTarifPamsimas() {
        const kunci = ['pamsimas_t1', 'pamsimas_t2', 'pamsimas_t3', 'pamsimas_beban'];
        const hasil = await Promise.all(kunci.map(k => this.getPengaturan(k, null)));
        kunci.forEach((k, i) => { if (hasil[i] != null) { try { localStorage.setItem(k, hasil[i]); } catch (e) {} } });
    },

    async simpanTarifPamsimas(t1, t2, t3, beban) {
        await Promise.all([
            this.simpanPengaturan('pamsimas_t1', t1),
            this.simpanPengaturan('pamsimas_t2', t2),
            this.simpanPengaturan('pamsimas_t3', t3),
            this.simpanPengaturan('pamsimas_beban', beban)
        ]);
        try {
            localStorage.setItem('pamsimas_t1', t1); localStorage.setItem('pamsimas_t2', t2);
            localStorage.setItem('pamsimas_t3', t3); localStorage.setItem('pamsimas_beban', beban);
        } catch (e) {}
    },

    // ---------- UTILITAS ----------
    // "Desil 7 (...)" -> 7 ; di luar 1-10 / bukan desil -> null
    nomorDesil(status) {
        const m = String(status || '').match(/desil\s*(\d{1,2})/i);
        const n = m ? parseInt(m[1], 10) : null;
        return (n >= 1 && n <= 10) ? n : null;
    },

    hitungTarifPamsimas(m3) {
        let pemakaian = parseFloat(m3) || 0;
        if (pemakaian === 0) return 0;
        let beban = parseFloat(localStorage.getItem('pamsimas_beban')) || 5000;
        let t1 = parseFloat(localStorage.getItem('pamsimas_t1')) || 10000;
        let t2 = parseFloat(localStorage.getItem('pamsimas_t2')) || 20000;
        let t3 = parseFloat(localStorage.getItem('pamsimas_t3')) || 30000;

        let tarifAir = 0;
        if (pemakaian <= 10) tarifAir = t1;
        else if (pemakaian <= 20) tarifAir = t2;
        else tarifAir = t3;

        return tarifAir + beban;
    },

    formatRupiah(num) {
        return 'Rp ' + (Number(num) || 0).toLocaleString('id-ID');
    },

    formatTanggal(str) {
        if (!str) return '-';
        const d = new Date(str);
        if (isNaN(d.getTime())) return str;
        return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    },

    maskNIK(nik) {
        return Mask.nik(nik, false);
    }
};

// 3. SENSOR DATA PRIBADI UNTUK TAMPILAN (UU PDP)
// Data dari server sudah disensor untuk tamu; fungsi ini juga membersihkan karakter HTML
// dan menyensor data mentah pada mode cadangan.
const Mask = {
    esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    // "SUROTO HADI" -> "S***** H***"
    nama(nama, buka = false) {
        const s = String(nama == null ? '' : nama).trim();
        if (!s || s === '-') return '-';
        if (buka) return this.esc(s);
        return this.esc(s.split(/\s+/).map(k => k.length <= 1 ? k : k[0] + '*'.repeat(Math.min(k.length - 1, 5))).join(' '));
    },
    // "3323010000000012" -> "3323**********12"
    nik(nik, buka = false) {
        const s = String(nik == null ? '' : nik).trim();
        if (!s || s === '-') return '-';
        if (buka) return this.esc(s);
        if (s.length <= 6) return '*'.repeat(s.length);
        return this.esc(s.slice(0, 4) + '*'.repeat(s.length - 6) + s.slice(-2));
    },
    // Boleh melihat data asli milik dusun ini?
    boleh(dusun) { return AuthService.canManage(dusun); },
    tutup: '🔒 Disensor'
};

// Bersihkan penanda sesi versi lama
try { sessionStorage.removeItem('admin_logged_in'); sessionStorage.removeItem('kadus_logged_in'); } catch (e) {}

window.DataService = DataService;
window.AuthService = AuthService;
window.DAFTAR_DUSUN = DAFTAR_DUSUN;
window.Mask = Mask;