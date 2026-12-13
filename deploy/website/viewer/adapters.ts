// Public portraits are pre-sized. No image proxy or authenticated URL.
export const getImageProps = (props: object) => ({ props });
export const locale = document.documentElement.lang.startsWith('zh') ? 'zh' : 'en';
export const say = (en: string, zh: string) => locale === 'zh' ? zh : en;
