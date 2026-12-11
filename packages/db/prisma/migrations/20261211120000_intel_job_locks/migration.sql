-- Trava dos jobs da Inteligência (plano 038): uma linha por empresa e faixa.
-- NIGHTLY e REFRESH dividem a faixa NIGHTLY_REFRESH; os outros, o próprio nome.
-- Só cria a tabela nova: não toca em nenhuma tabela nem dado existente.

-- CreateTable
CREATE TABLE "intel_job_locks" (
    "companyId" TEXT NOT NULL,
    "lane" TEXT NOT NULL,
    "runId" TEXT,
    "lockedUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "intel_job_locks_pkey" PRIMARY KEY ("companyId","lane")
);

-- AddForeignKey
ALTER TABLE "intel_job_locks" ADD CONSTRAINT "intel_job_locks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
