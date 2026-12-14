// Códigos que o motor usa para si: 'eval' (casos de regressão) e '*' (a
// equipe toda, nas perdas). Um vendedor de verdade com esses códigos
// misturava o custo dele com o do eval (plano 028).
export const RESERVED_VENDOR_CODES = ['eval', '*'] as const
export const isReservedVendorCode = (code: string | null | undefined) =>
  !!code && (RESERVED_VENDOR_CODES as readonly string[]).includes(code.trim())
