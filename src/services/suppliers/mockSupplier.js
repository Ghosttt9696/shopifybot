import crypto from 'node:crypto';

function randomAlnum(length) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function generateFormattedCode(productId) {
  switch (productId) {
    case 'ps-store-tr':
      return `${randomAlnum(4)}-${randomAlnum(4)}-${randomAlnum(4)}`;
    case 'apple-gift-us':
      return `X${randomAlnum(15)}`;
    case 'xbox-gamepass':
      return Array.from({ length: 5 }, () => randomAlnum(5)).join('-');
    case 'roblox-card':
      return `RI-${randomAlnum(4)}-${randomAlnum(4)}-${randomAlnum(4)}`;
    case 'valorant-vp':
      return `RA-${randomAlnum(4)}-${randomAlnum(4)}-${randomAlnum(4)}`;
    default:
      return `${randomAlnum(4)}-${randomAlnum(4)}-${randomAlnum(4)}-${randomAlnum(4)}`;
  }
}

/**
 * Sandbox / Instant Mock Supplier.
 * Simulates real digital code issuance or direct account top-up fulfillment.
 */
export const mockSupplier = {
  name: 'kamilpay-sandbox-inventory',

  async fulfillOrder({ order, product, sku, targetPayload }) {
    const txId = `SUP-${Date.now().toString(36).toUpperCase()}-${randomAlnum(4)}`;

    if (product.delivery_type === 'redeem_code') {
      const code = generateFormattedCode(product.id);
      return {
        success: true,
        supplierName: this.name,
        supplierTxId: txId,
        deliveryResult: {
          type: 'redeem_code',
          code,
          skuLabel: sku.label,
          region: product.region,
          serial: `SN-${randomAlnum(10)}`,
          instructions: product.instructions,
          deliveredAt: new Date().toISOString(),
        },
      };
    }

    // Account top-up delivery (Steam, PUBG Mobile, Genshin Impact)
    const targetAccount =
      targetPayload.login ||
      targetPayload.playerId ||
      targetPayload.uid ||
      targetPayload.riotId ||
      'Account';

    return {
      success: true,
      supplierName: this.name,
      supplierTxId: txId,
      deliveryResult: {
        type: 'account_topup',
        targetAccount,
        server: targetPayload.server || null,
        creditedValue: sku.label,
        receiptNumber: txId,
        instructions: `Зачислено ${sku.label} на аккаунт ${targetAccount}${targetPayload.server ? ` (${targetPayload.server})` : ''}.`,
        deliveredAt: new Date().toISOString(),
      },
    };
  },
};
