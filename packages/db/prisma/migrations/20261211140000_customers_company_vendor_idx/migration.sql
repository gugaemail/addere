-- Plano 045: carteira do vendedor. CONCURRENTLY para não travar a escrita
-- de nenhuma empresa durante a criação. Um comando por migration: o
-- CONCURRENTLY não roda dentro de transação com outros comandos.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "customers_companyId_vendorCode_idx" ON "customers"("companyId", "vendorCode");
