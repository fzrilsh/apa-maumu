import { describe, expect, it } from 'vitest';
import { canAutoExecuteTool, mergePromptParamsFallback } from './promptParams';

describe('promptParams fallback & auto-execution rules', () => {
  it('extracts URL and color from natural QR prompt even when server omits them', () => {
    const res = mergePromptParamsFallback(
      'qr',
      'buatin qr untuk link https://fazrilsh.com, warna hijau pandan ya'
    );
    expect(res?.qr_mode).toBe('url');
    expect(res?.qr_content).toBe('https://fazrilsh.com');
    expect(res?.qr_color).toBe('hijau');
    expect(canAutoExecuteTool('qr', undefined, res, false)).toBe(true);
  });

  it('extracts compress KB targets and pas-photo specs accurately', () => {
    const comp = mergePromptParamsFallback(
      'compress',
      'kecilin foto ini supaya di bawah 200 kb dong'
    );
    expect(comp?.compress_target_kb).toBe(200);
    expect(canAutoExecuteTool('compress', undefined, comp, true)).toBe(true);
    expect(canAutoExecuteTool('compress', undefined, comp, false)).toBe(false);

    const photo = mergePromptParamsFallback(
      'pas-photo',
      'ubah ke pas foto ukuran 4x6 latar biru'
    );
    expect(photo?.photo_ratio).toBe('4x6');
    expect(photo?.photo_bg).toBe('biru');
    expect(canAutoExecuteTool('pas-photo', undefined, photo, true)).toBe(true);
  });

  it('only auto-runs /surat when sender, recipient, and purpose are all present', () => {
    expect(
      canAutoExecuteTool(
        'surat',
        undefined,
        { surat_type: 'izin', surat_purpose: 'Izin tidak masuk kuliah' },
        false
      )
    ).toBe(false);

    expect(
      canAutoExecuteTool(
        'surat',
        undefined,
        {
          surat_type: 'izin',
          surat_sender: 'Budi',
          surat_recipient: 'HRD PT Maju',
          surat_purpose: 'Izin sakit hari ini'
        },
        false
      )
    ).toBe(true);
  });
});
