-- Idempotência do POST /orders (plano 026): id gerado no app por pedido
ALTER TABLE "orders" ADD COLUMN "clientRequestId" TEXT;

CREATE UNIQUE INDEX "orders_companyId_clientRequestId_key" ON "orders"("companyId", "clientRequestId");
