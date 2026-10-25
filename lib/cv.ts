// lib/cv.ts — tipe & helper CV yang aman dipakai di komponen klien.
// Dipisah dari lib/content.ts karena file itu mengimpor Supabase + fs (khusus server).

// CV yang bisa diganti-ganti dari /dashboard. `url` boleh:
//   - kosong        -> pakai file default di public/ (DEFAULT_CV_URL)
//   - "/..."        -> file statis di folder public
//   - "https://..." -> hasil upload ke Supabase Storage
export interface CvDoc {
    url: string;
    label: string;
    originalName: string;
    updatedAt: string;
}

// CV bawaan repo — dipakai selama belum ada yang di-upload dari dashboard.
export const DEFAULT_CV_URL = '/assets/cv/Galuh Wikri Ramadhan_cv.pdf';

export const EMPTY_CV: CvDoc = {
    url: '',
    label: 'Curriculum Vitae — Galuh Wikri Ramadhan',
    originalName: 'Galuh Wikri Ramadhan_cv.pdf',
    updatedAt: '',
};

// Normalisasi cv dari dokumen lama (belum punya field cv) atau data.json.
export function normalizeCv(cv?: Partial<CvDoc> | null): CvDoc {
    return { ...EMPTY_CV, ...(cv || {}) };
}

// Path final yang dipakai halaman portofolio.
export const cvHref = (cv?: Partial<CvDoc> | null) => (cv?.url || '').trim() || DEFAULT_CV_URL;

// True kalau CV berasal dari Storage (hasil upload dashboard), bukan file bawaan repo.
export const isUploadedCv = (cv?: Partial<CvDoc> | null) =>
    cvHref(cv).includes('/storage/v1/object/public/');
