/**
 * 个人中心 · 头像本地持久化（Mock 阶段）
 *
 * 真实后端接入时，把 readAvatarFile 的产物改为上传接口的返回值即可，
 * 页面与调用方无需改动。
 */
import { readStore, STORAGE_KEYS, writeStore } from './storage';

/** 头像原图大小上限 2MB */
export const AVATAR_MAX_SIZE = 2 * 1024 * 1024;

/** 头像压缩后的最大边长，避免 localStorage 体积过大 */
const AVATAR_MAX_EDGE = 256;

export function getUserAvatar(username?: string): string | undefined {
  if (!username) return undefined;
  const all = readStore<Record<string, string>>(STORAGE_KEYS.userAvatars, {});
  return all[username];
}

export function saveUserAvatar(username: string, dataUrl: string): void {
  const all = readStore<Record<string, string>>(STORAGE_KEYS.userAvatars, {});
  writeStore(STORAGE_KEYS.userAvatars, { ...all, [username]: dataUrl });
}

export function clearUserAvatar(username: string): void {
  const all = readStore<Record<string, string>>(STORAGE_KEYS.userAvatars, {});
  const next = { ...all };
  delete next[username];
  writeStore(STORAGE_KEYS.userAvatars, next);
}

/**
 * 读取图片文件并等比压缩为 dataURL。
 * 缩放到 256px 以内，保证 localStorage 可容纳且头像足够清晰。
 */
export function readAvatarFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('请选择图片文件（PNG / JPG / WEBP）'));
      return;
    }
    if (file.size > AVATAR_MAX_SIZE) {
      reject(new Error('图片大小不能超过 2MB'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('图片读取失败，请重试'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('图片格式不支持，请更换图片'));
      image.onload = () => {
        const ratio = Math.min(
          AVATAR_MAX_EDGE / image.width,
          AVATAR_MAX_EDGE / image.height,
          1,
        );
        const width = Math.max(1, Math.round(image.width * ratio));
        const height = Math.max(1, Math.round(image.height * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('当前浏览器不支持图片处理'));
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        resolve(canvas.toDataURL('image/png'));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
