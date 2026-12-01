document.getElementById("year").textContent = new Date().getFullYear();

// O catálogo será preenchido quando as integrações das lojas forem configuradas.
// Não exibimos preços ou descontos fictícios.
const search = document.getElementById("search");
const storeFilter = document.getElementById("store-filter");
const categoryFilter = document.getElementById("category-filter");
const grid = document.getElementById("offer-grid");

function applyFilters() {
  const query = search.value.trim();
  const store = storeFilter.value;
  const category = categoryFilter.value;
  // Mantém a experiência de busca pronta enquanto o catálogo está vazio.
  if (!query && store === "all" && category === "all") return;
  grid.innerHTML = '<div class="empty-state"><div class="empty-icon">⌕</div><h3>Nenhuma oferta disponível ainda.</h3><p>As integrações das lojas estão pendentes. Volte em breve para consultar o catálogo.</p><span class="empty-status">CATÁLOGO EM CONFIGURAÇÃO</span></div>';
}
[search, storeFilter, categoryFilter].forEach(el => el.addEventListener("input", applyFilters));
[storeFilter, categoryFilter].forEach(el => el.addEventListener("change", applyFilters));