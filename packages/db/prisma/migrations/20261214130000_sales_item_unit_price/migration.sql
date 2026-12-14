-- Preço unitário líquido da nota (D2_PRCVEN), de onde sai o último preço do
-- cliente no app (plano 050). Nula: sem a coluna preco_unit na consulta de vendas.
-- ADD COLUMN sem padrão não reescreve a tabela.
ALTER TABLE "intel_sales_items" ADD COLUMN "unitPrice" DECIMAL(14,4);
