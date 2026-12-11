-- Relatório semanal do piloto na API (plano 040): a segunda-feira (AAAA-MM-DD,
-- São Paulo) da última semana cujo relatório saiu. Nulo = nenhum ainda.
-- AlterTable
ALTER TABLE "pilots" ADD COLUMN     "weeklyReportWeek" TEXT;
