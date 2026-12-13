import { z } from 'zod';
import type { Service } from './services.ts';

const services: Record<Service, [string, string]> = {
  gmail: ['Gmail API', 'gmail.googleapis.com'],
  calendar: ['Google Calendar API', 'calendar-json.googleapis.com'],
  drive: ['Google Drive API', 'drive.googleapis.com'],
  docs: ['Google Docs API', 'docs.googleapis.com'],
  sheets: ['Google Sheets API', 'sheets.googleapis.com'],
  contacts: ['People API', 'people.googleapis.com'],
};
const cause = z.object({ reason: z.string().optional() });
const envelope = z.object({ error: cause.extend({
  code: z.number().int().min(400).max(599).optional(), status: z.string().optional(),
  errors: z.array(cause).optional(), details: z.array(cause).optional(),
}) });

// Only recognized codes and locally constructed instructions may enter the model transcript.
// Google messages, links and ErrorInfo metadata can contain private resource and project IDs.
export function googleFailure(service: Service, raw: string, httpStatus?: number): string {
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { /* Non-JSON proxy/CLI response. */ }
  const error = envelope.safeParse(payload).data?.error;
  const code = httpStatus ?? error?.code;
  const reasons = [error?.reason, ...(error?.details ?? []).map(d => d.reason),
    ...(error?.errors ?? []).map(e => e.reason), error?.status];
  const [api, slug] = services[service];
  const prefix = `${api}${code ? ` HTTP ${code}` : ''}`;
  const guidance: [string[], string][] = [
    [['accessNotConfigured', 'SERVICE_DISABLED'], `接続先の Google Cloud プロジェクトで ${api} が無効か、有効化がまだ反映されていません。https://console.cloud.google.com/apis/library/${slug} で確認し、有効化直後なら数分待ってください。`],
    [['ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientPermissions'], 'OAuth の権限が不足しています。Bot の「MCP」→「Google Workspace」で必要な権限を選び、再接続してください。'],
    [['authError', 'UNAUTHENTICATED', 'ACCESS_TOKEN_EXPIRED'], '認証が無効です。Bot の「MCP」→「Google Workspace」で再ログインしてください。'],
    [['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded', 'RESOURCE_EXHAUSTED'], '利用制限に達しました。API の割り当てと実行頻度を確認してください。'],
    [['domainPolicy', 'ORG_RESTRICTION_VIOLATION'], '組織のポリシーで制限されています。管理者に確認してください。'],
    [['insufficientFilePermissions'], '対象ファイルの共有権限を確認してください。'],
  ];
  for (const [names, message] of guidance) {
    const reason = names.find(name => reasons.includes(name));
    if (reason) return `${prefix} (${reason}): ${message}`;
  }
  const fallback: Record<number, string> = {
    400: '入力形式や指定範囲を確認してください。',
    401: '認証が無効です。MCP で再ログインしてください。',
    403: 'アクセスが拒否されました。原因は未特定です。対象の共有権限・OAuth 権限・API の有効化を確認してください。',
    404: '対象が見つからないか閲覧できません。ID と共有権限を確認してください。',
    409: '変更が競合しました。対象を再取得して状態を確認してください。',
    429: '利用制限に達しました。実行頻度と割り当てを確認してください。',
  };
  return `${prefix}: ${code && code >= 500 ? 'サービス側でエラーが発生しました。' : fallback[code ?? 0] ?? 'リクエストに失敗しました。原因は未特定です。'}`;
}
