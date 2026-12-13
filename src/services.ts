export const googleServices = {
  gmail: 'Gmail', calendar: 'Google カレンダー', drive: 'Google ドライブ',
  docs: 'Google ドキュメント', sheets: 'Google スプレッドシート', contacts: 'Google コンタクト',
};
export type Service = keyof typeof googleServices;
export type Access = Partial<Record<Service, 'read' | 'write'>>;
export type Connections = {
  google?: { email: string; access: Access; method: 'oauth' | 'gws' };
  linear?: { method: 'oauth' | 'key'; write: boolean; tools: string[] };
};
