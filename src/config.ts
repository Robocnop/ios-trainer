export const CONFIG = {
  discordClientId: (import.meta.env.VITE_DISCORD_CLIENT_ID as string | undefined) ?? '',
  apiUrl: ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, ''),
};

export const isConfigured = (): boolean => !!CONFIG.discordClientId && !!CONFIG.apiUrl;
