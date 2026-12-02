/* Мост между голосовым помощником и формой подачи: форма публикует своё состояние и действия. */
export interface FormBridge {
  started: boolean;
  step: number;
  busy: string;
  formError: string;
  errors: Record<string, string | undefined>;
  draft: { category: string; region: string; org: string; city: string; period: string; description: string; persons: string; legal: boolean; anonymity: string };
  submitted: { code: string; phrase: string } | null;
  start(): void;
  set(k: string, v: string | boolean): void;
  go(step: number): void;
  submit(): void;
}
export const bridge: { current: FormBridge | null } = { current: null };
