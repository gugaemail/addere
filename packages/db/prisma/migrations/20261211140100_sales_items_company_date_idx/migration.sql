-- Plano 045: vendas do período da equipe toda (gerente e deleteMany do sync).
-- CONCURRENTLY e um comando só, pelo mesmo motivo da migration anterior.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "intel_sales_items_companyId_date_idx" ON "intel_sales_items"("companyId", "date");
