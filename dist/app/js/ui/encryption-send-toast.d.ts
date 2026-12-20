export function dismissEncryptionSendToast(): void;
export function confirmEncryptionSend(input: { warning: string; preference: string; composer?: Element | null }): Promise<boolean>;
