/** True in the browser build (`vite build --mode web`), false in the desktop app. */
export const isWeb = import.meta.env.MODE === 'web'
