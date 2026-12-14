-- Opções do app por empresa (plano 049). Nula: vale o padrão de antes.
ALTER TABLE "companies" ADD COLUMN "appConfig" JSONB;
