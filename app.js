const DIAS_MIN_ATRASO = 4;

function parseValor(valor) {
  if (!valor) return 0;
  return parseFloat(valor.replace(/\./g, "").replace(",", "."));
}

async function processar() {
  const status = document.getElementById("status");
  const resultado = document.getElementById("resultado");
  const tbody = document.getElementById("tabelaResultados");
  const resumo = document.getElementById("resumo");

  const file = document.getElementById("pdfInput").files[0];
  if (!file) {
    alert("Selecione um PDF");
    return;
  }

  status.innerText = "Lendo PDF...";
  tbody.innerHTML = "";
  resultado.classList.add("hidden");
  resumo.classList.add("hidden");

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

  let problemas = [];
  let clienteAtual = null;

  for (let p = 1; p <= pdf.numPages; p++) {
    status.innerText = `Processando página ${p} de ${pdf.numPages}...`;
    const page = await pdf.getPage(p);
    const textContent = await page.getTextContent();

    // 1️⃣ Captura texto com coordenadas
    const items = textContent.items
      .map((i) => ({
        text: i.str.trim(),
        x: Math.round(i.transform[4]),
        y: Math.round(i.transform[5]),
      }))
      .filter((i) => i.text !== "");

    // 2️⃣ Agrupa por linha (Y)
    const linhasMap = {};
    for (const item of items) {
      if (!linhasMap[item.y]) linhasMap[item.y] = [];
      linhasMap[item.y].push(item);
    }

    // 3️⃣ Reconstrói linhas ordenadas (top → bottom) usando coordenada Y
    const yKeys = Object.keys(linhasMap)
      .map((k) => parseInt(k, 10))
      .sort((a, b) => b - a); // maior Y primeiro (top da página)
    const linhas = yKeys.map((y) =>
      linhasMap[y].sort((a, b) => a.x - b.x).map((i) => i.text)
    );

    // 4️⃣ Processa cada linha lógica
    for (let idx = 0; idx < linhas.length; idx++) {
      const cols = linhas[idx];
      const linha = cols.join(" ");

      // Detecta cliente - padrão: "Cliente: NUMERO - NOME_LONGO"
      const matchClienteLinha = linha.match(/Cliente:\s*\d+\s*-\s*(.+)$/i);
      if (matchClienteLinha && matchClienteLinha[1]) {
        let nomeCliente = matchClienteLinha[1].trim();

        // Remove quaisquer tokens monetários que possam aparecer junto ao nome
        nomeCliente = nomeCliente.replace(/[\d.]*\d+,\d{2}/g, '').trim();

        // Remove textos e palavras indesejadas que seguem o nome
        nomeCliente = nomeCliente.replace(/\s+(Total|Pago|Pedido|Nota|Empresa|Tipo).*$/i, '').trim();

        // Remove siglas de estado ou letras isoladas no final (ex: "ES", "C")
        nomeCliente = nomeCliente.replace(/\s+[A-Z]{1,3}\s*$/i, '').trim();

        // Normaliza espaços múltiplos
        nomeCliente = nomeCliente.replace(/\s{2,}/g, ' ').trim();

        if (nomeCliente.length > 2) {
          clienteAtual = nomeCliente;
        }
        continue;
      }

      // Ignora se não parecer parcela com data
      if (!/\d{2}\/\d{2}\/\d{4}/.test(linha)) continue;

      // Extrai valores no formato XX.XXX,XX ou XXXX,XX
      const valores = linha.match(/[\d.]*\d+,\d{2}/g);
      if (!valores || valores.length < 3) continue;

      // Extrai datas
      const datas = linha.match(/\d{2}\/\d{2}\/\d{4}/g);
      if (!datas || datas.length < 1) continue;

      // Extrai data de pagamento (última data da linha) e timestamp para ordenação
      let paymentDate = null;
      let paymentTs = null;
      try {
        const pagStr = datas[datas.length - 1];
        const [pd, pm, py] = pagStr.split("/");
        paymentDate = new Date(Date.UTC(parseInt(py, 10), parseInt(pm, 10) - 1, parseInt(pd, 10)));
        paymentTs = paymentDate.getTime();
      } catch (e) {
        paymentDate = null;
        paymentTs = null;
      }

      // Extrai parcela (número antes da data)
      const matchParcela = linha.match(/\b(\d+)\s+\d{2}\/\d{2}\/\d{4}/);
      const parcela = matchParcela ? matchParcela[1] : "N/A";

      // Os três primeiros valores: original, com juros, pagamento recebido
      const valorOriginal = parseValor(valores[0]);
      const valorComJuros = parseValor(valores[1]);
      const valorPago = parseValor(valores[2]);

      // Extrai dias de atraso: primeiro tenta pegar 3 posições à direita do número da parcela
      let diasAtraso = null;
      if (parcela !== "N/A") {
        try {
          const parcelaRegex = new RegExp(`^${parcela}\\b`);
          const pIdx = cols.findIndex((t) => parcelaRegex.test(t));
          if (pIdx >= 0 && cols.length > pIdx + 3) {
            const candidate = cols[pIdx + 3];
            const m = candidate.match(/(\d{1,3})/);
            if (m) diasAtraso = parseInt(m[1], 10);
          }
        } catch (e) {
          // regex escape failure - ignore and fallback
        }
      }

      // Se não encontrou pela posição, tenta usar rótulos nas linhas anteriores
      if (diasAtraso === null) {
        const prev1 = idx - 1 >= 0 ? linhas[idx - 1].join(" ") : "";
        const prev2 = idx - 2 >= 0 ? linhas[idx - 2].join(" ") : "";
        const prevCombined = `${prev2} ${prev1}`;
        if (/\bDias\b|Dias\s*Atraso/i.test(prevCombined)) {
          // remove datas e valores para deixar apenas números soltos
          let s = linha.replace(/\d{2}\/\d{2}\/\d{4}/g, "");
          s = s.replace(/[\d.]*\d+,\d{2}/g, "");
          const m = s.match(/\b(\d{1,3})\b/);
          if (m) diasAtraso = parseInt(m[1], 10);
        }
      }

      // Se ainda não encontrou, tenta capturar "X dias" inline (fallback)
      if (diasAtraso === null) {
        const diasMatch = linha.match(/\b(\d{1,3})\s+dias?\b/i);
        diasAtraso = diasMatch ? parseInt(diasMatch[1]) : 0;
      }

      // Identifica inconsistência: pagamento recebido mas menor que valor com juros
      if (valorPago > 0 && valorPago < valorComJuros) {
        const diferenca = valorComJuros - valorPago;
        problemas.push({
          cliente: clienteAtual || "Não identificado",
          documento: "PDF",
          parcela,
          dias: diasAtraso !== null && diasAtraso !== undefined ? diasAtraso : "N/A",
          valorOriginal: valores[0],
          valorComJuros: valores[1],
          valorPago: valores[2],
          diferenca: diferenca,
          paymentDate: paymentDate ? `${String(paymentDate.getUTCDate()).padStart(2, '0')}/${String(paymentDate.getUTCMonth() + 1).padStart(2, '0')}/${paymentDate.getUTCFullYear()}` : null,
          paymentTs: paymentTs,
          problema: `Faltam R$ ${diferenca.toFixed(2).replace(".", ",")} de juros`,
        });
      }
    }
  }

  // Ordena resultados por data de pagamento (mais antigo → mais novo)
  problemas.sort((a, b) => {
    const ta = a.paymentTs || 0;
    const tb = b.paymentTs || 0;
    return ta - tb;
  });

  if (problemas.length === 0) {
    status.innerText = "Nenhuma inconsistência encontrada.";
    return;
  }

  // 5️⃣ Calcula valor total perdido
  let totalPerdido = 0;
  for (const p of problemas) {
    totalPerdido += p.diferenca;
  }

  // 6️⃣ Renderiza tabela com agrupamento por data de pagamento
  // Agrupa problemas por data de pagamento
  const porData = new Map();
  for (const p of problemas) {
    const data = p.paymentDate || "Sem data";
    if (!porData.has(data)) porData.set(data, []);
    porData.get(data).push(p);
  }

  // Renderiza por grupo de data
  for (const [data, registros] of porData.entries()) {
    // Adiciona header da data
    const trHeader = document.createElement("tr");
    trHeader.className = "row-data-header";
    trHeader.innerHTML = `<td colspan="7" style="background: #e8f4f8; font-weight: bold; padding: 10px; text-align: center; border-top: 2px solid #2563eb;">Data de Pagamento: ${data}</td>`;
    tbody.appendChild(trHeader);

    // Adiciona registros dessa data
    for (const p of registros) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${p.cliente}</td>
        <td>${p.parcela}</td>
        <td>${p.dias}</td>
        <td>${p.valorOriginal}</td>
        <td>${p.valorComJuros}</td>
        <td>${p.valorPago}</td>
        <td>${p.problema}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  // Exibe resumo e tabela
  document.getElementById("totalPerdido").innerText = `R$ ${totalPerdido.toFixed(2).replace(".", ",")}`;
  resumo.classList.remove("hidden");
  resultado.classList.remove("hidden");
  status.innerText = `Foram encontrados ${problemas.length} casos com possível falha de cobrança.`;
}
