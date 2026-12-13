import type { VttgModuleApi } from '@/types/vttg';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createHostApi } from '@/testing/apiStub';

import { buildAvatarFileName, importAvatar } from './avatar';

/**
 * Собирает заглушку API с файлами мира.
 *
 * @param upload - реализация загрузки файла
 * @returns заглушка API, достаточная для `importAvatar`
 */
function createApi(upload?: VttgModuleApi['assets']): VttgModuleApi {
  return createHostApi(upload ? { assets: upload } : {});
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('buildAvatarFileName', () => {
  it('берёт имя файла из ссылки', () => {
    expect(
      buildAvatarFileName('https://ttg.club/media/gogi-portrait.webp', 'Гоги'),
    ).toBe('gogi-portrait.webp');
  });

  it('отбрасывает параметры запроса', () => {
    expect(buildAvatarFileName('https://ttg.club/a/b.png?v=2', 'Гоги')).toBe(
      'b.png',
    );
  });

  it('у встроенной картинки берёт расширение из её типа', () => {
    expect(
      buildAvatarFileName('data:image/webp;base64,UklGRg==', 'Гоги Дварф'),
    ).toBe('гоги-дварф.webp');
  });

  it('у встроенной картинки незнакомого типа ставит png', () => {
    expect(buildAvatarFileName('data:image/x-unknown;base64,AA==', '')).toBe(
      'avatar.png',
    );
  });

  it('собирает имя из персонажа, если в ссылке расширения нет', () => {
    expect(buildAvatarFileName('https://ttg.club/avatars/42', 'Гоги Дварф')).toBe(
      'гоги-дварф.png',
    );
  });
});

describe('importAvatar', () => {
  it('ничего не делает, когда картинки на листе нет', async () => {
    expect(await importAvatar(createApi(), null, 'Гоги')).toEqual({
      path: null,
    });
  });

  it('кладёт картинку в файлы мира и возвращает путь оттуда', async () => {
    const upload = vi.fn(async () => ({
      url: 'http://localhost:30001/assets/avatars/gogi.webp',
      relativePath: 'avatars/gogi.webp',
    }));

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(
        new Blob(['картинка'], { type: 'image/png' }),
        { status: 200 },
      )),
    );

    const result = await importAvatar(
      createApi({ upload, resolveUrl: vi.fn() }),
      'https://ttg.club/media/gogi.png',
      'Гоги',
    );

    expect(upload).toHaveBeenCalledWith('avatars', 'gogi.png', expect.anything());
    expect(result).toEqual({ path: 'avatars/gogi.webp' });
  });

  it('не кладёт в мир страницу, пришедшую вместо картинки', async () => {
    const upload = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(
        new Blob(['<!doctype html>'], { type: 'text/html' }),
        { status: 200 },
      )),
    );

    const result = await importAvatar(
      createApi({ upload, resolveUrl: vi.fn() }),
      'https://ttg.club/media/gogi.png',
      'Гоги',
    );

    expect(upload).not.toHaveBeenCalled();
    expect(result.path).toBe('https://ttg.club/media/gogi.png');
    expect(result.warning).toMatch(/text\/html/);
  });

  it('неполную ссылку не качает и в актёра не кладёт', async () => {
    const fetchSpy = vi.fn();
    const upload = vi.fn();

    vi.stubGlobal('fetch', fetchSpy);

    const result = await importAvatar(
      createApi({ upload, resolveUrl: vi.fn() }),
      '/s3/character-sheets/user/gogi.webp',
      'Гоги',
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(result.path).toBeNull();
    expect(result.warning).toMatch(/неполную ссылку/);
  });

  it('оставляет ссылку и объясняет, если сайт не отдал картинку', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 403 })),
    );

    const result = await importAvatar(
      createApi({ upload: vi.fn(), resolveUrl: vi.fn() }),
      'https://ttg.club/media/gogi.png',
      'Гоги',
    );

    expect(result.path).toBe('https://ttg.club/media/gogi.png');
    expect(result.warning).toMatch(/403/);
  });

  it('оставляет ссылку, если доступа к файлам мира нет вовсе', async () => {
    const result = await importAvatar(
      createApi(),
      'https://ttg.club/media/gogi.png',
      'Гоги',
    );

    expect(result.path).toBe('https://ttg.club/media/gogi.png');
    expect(result.warning).toMatch(/assets/);
  });

  it('встроенную картинку кладёт в файлы мира под именем с её расширением', async () => {
    const upload = vi.fn(async () => ({
      relativePath: 'avatars/гоги.webp',
      url: '/files/avatars/гоги.webp',
    }));

    const result = await importAvatar(
      createApi({ upload, resolveUrl: vi.fn() }),
      'data:image/webp;base64,UklGRg==',
      'Гоги',
    );

    expect(upload).toHaveBeenCalledWith('avatars', 'гоги.webp', expect.any(Blob));
    expect(result.path).toBe('avatars/гоги.webp');
  });

  it('встроенную картинку при отказе не оставляет строкой в актёре', async () => {
    const result = await importAvatar(
      createApi(),
      'data:image/webp;base64,UklGRg==',
      'Гоги',
    );

    expect(result.path).toBeNull();
    expect(result.warning).toMatch(/assets/);
  });
});
