const DIAS_MIN_ATRASO = 4;

async function processar() {
  const status = document.getElementById("status");
  const file = document.getElementById("pdfInput").files[0];

  if (!file) {
    alert("Selecione um PDF");
    return;
  }

  status.innerText = "Lendo PDF...";

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

  let textoCompleto = "";

  for (let i = 1; i <= pdf.numPages; i++) {
    status.innerText = `Processando página ${i} de ${pdf.numPages}...`;
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();
    const pageText = textContent.items.map(i => i.str).join(" ");
    textoCompleto += pageText + "\n";
  }

  console.log(textoCompleto);
  status.innerText = "PDF carregado com sucesso (veja o console)";
}
