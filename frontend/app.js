const fileInput = document.querySelector("#receipt-file");
const dropzone = document.querySelector("#dropzone");
const statusNode = document.querySelector("#status");
const workspace = document.querySelector("#workspace");
const imagePreview = document.querySelector("#receipt-preview");
const warningsNode = document.querySelector("#warnings");
const merchantInput = document.querySelector("#merchant");
const dateInput = document.querySelector("#date");
const totalInput = document.querySelector("#total");
const categoryInput = document.querySelector("#category");
const itemsEditor = document.querySelector("#items-editor");
const reviewedInput = document.querySelector("#reviewed");
const exportButton = document.querySelector("#export");
const amountCheck = document.querySelector("#amount-check");
const ocrLines = document.querySelector("#ocr-lines");
const geminiKey = document.querySelector("#gemini-key");
const geminiConsent = document.querySelector("#gemini-consent");
const geminiButton = document.querySelector("#gemini-review");
const geminiResult = document.querySelector("#gemini-result");
const receiptQueue = document.querySelector("#receipt-queue");
const receiptList = document.querySelector("#receipt-list");
const cameraPanel = document.querySelector("#camera-panel");
const cameraVideo = document.querySelector("#camera-video");
const summaryPanel = document.querySelector("#summary-panel");

const receipts = [];
let currentId = null;
let originalFile = null;
let originalObjectUrl = null;
let cameraStream = null;
let zoom = 1;
let rotation = 0;
let changingFromServer = false;
let processing = false;
let summaryTimer = null;

function showStatus(message, kind = "") {
  statusNode.textContent = message;
  statusNode.className = `status ${kind}`;
}

function activeReceipt() {
  return receipts.find((receipt) => receipt.id === currentId) ?? null;
}

function currentPayload() {
  const items = [...itemsEditor.querySelectorAll(".item-row")].map((row) => ({
    name: row.querySelector('[data-field="name"]').value.trim(),
    quantity: row.querySelector('[data-field="quantity"]').value.trim(),
    unit_price: row.querySelector('[data-field="unit_price"]').value.trim(),
    amount: row.querySelector('[data-field="amount"]').value.trim(),
    raw_text: row.querySelector('[data-field="raw_text"]').value,
    ocr_line_indices: JSON.parse(row.dataset.lineIndices || "[]"),
  }));
  const fields = {
    merchant: merchantInput.value.trim(),
    date: dateInput.value,
    total: totalInput.value.trim(),
    expense_category: categoryInput.value.trim(),
    items: items.filter((item) => item.name || item.amount || item.raw_text),
  };
  const receipt = activeReceipt();
  return {
    fields,
    ocr_lines: receipt?.ocr_lines ?? [],
    ocr_text: receipt?.ocr_text ?? "",
    arithmetic_check: receipt?.arithmetic_check ?? {},
    reviewed: reviewedInput.checked,
  };
}

function saveCurrentReceipt() {
  const receipt = activeReceipt();
  if (!receipt || !workspace.classList.contains("hidden")) return;
  Object.assign(receipt, currentPayload());
}

function payloadForExport(receipt) {
  if (receipt.id === currentId) return currentPayload();
  return {
    fields: receipt.fields,
    ocr_lines: receipt.ocr_lines ?? [],
    ocr_text: receipt.ocr_text ?? "",
    arithmetic_check: receipt.arithmetic_check ?? {},
    reviewed: receipt.reviewed ?? false,
  };
}

function renderWarnings(warnings = []) {
  warningsNode.replaceChildren();
  if (!warnings.length) {
    warningsNode.classList.add("hidden");
    return;
  }
  const list = document.createElement("ul");
  for (const warning of warnings) {
    const item = document.createElement("li");
    item.textContent = warning;
    list.append(item);
  }
  const heading = document.createElement("strong");
  heading.textContent = "확인할 항목";
  warningsNode.append(heading, list);
  warningsNode.classList.remove("hidden");
}

function renderOcrLines(lines = []) {
  ocrLines.replaceChildren();
  for (const line of lines) {
    const row = document.createElement("div");
    row.className = "ocr-line";
    const text = document.createElement("span");
    text.textContent = line.text;
    const score = document.createElement("span");
    score.className = "ocr-line-score";
    score.textContent = line.score == null ? "점수 없음" : `모델 점수 ${Number(line.score).toFixed(3)}`;
    row.append(text, score);
    ocrLines.append(row);
  }
  if (!lines.length) {
    const empty = document.createElement("p");
    empty.className = "muted small";
    empty.textContent = "검출된 OCR 문자열이 없습니다.";
    ocrLines.append(empty);
  }
}

function addItemRow(item = {}) {
  const row = document.createElement("div");
  row.className = "item-grid item-row";
  row.dataset.lineIndices = JSON.stringify(item.ocr_line_indices ?? []);
  for (const [name, value, placeholder] of [
    ["name", item.name ?? "", "품목명"],
    ["quantity", item.quantity ?? "", "수량"],
    ["unit_price", item.unit_price ?? "", "단가"],
    ["amount", item.amount ?? "", "금액"],
  ]) {
    const input = document.createElement("input");
    input.dataset.field = name;
    input.value = value;
    input.placeholder = placeholder;
    input.setAttribute("aria-label", placeholder);
    input.addEventListener("input", markEdited);
    row.append(input);
  }
  const rawText = document.createElement("input");
  rawText.type = "hidden";
  rawText.dataset.field = "raw_text";
  rawText.value = item.raw_text ?? "";
  row.append(rawText);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "remove-item";
  remove.textContent = "×";
  remove.setAttribute("aria-label", "품목 삭제");
  remove.addEventListener("click", () => {
    row.remove();
    markEdited();
  });
  row.append(remove);
  itemsEditor.append(row);
}

function updatePreviewTransform() {
  imagePreview.style.transform = `scale(${zoom}) rotate(${rotation}deg)`;
}

function setOriginalFile(file) {
  originalFile = file;
  if (originalObjectUrl) URL.revokeObjectURL(originalObjectUrl);
  originalObjectUrl = file ? URL.createObjectURL(file) : null;
  imagePreview.src = originalObjectUrl ?? "";
  zoom = 1;
  rotation = 0;
  updatePreviewTransform();
}

function updateGeminiButton() {
  geminiButton.disabled = activeReceipt()?.state !== "done" || !originalFile || !geminiKey.value.trim() || !geminiConsent.checked;
}

function updateReviewAvailability() {
  const ready = Boolean(merchantInput.value.trim() && dateInput.value && totalInput.value.trim());
  reviewedInput.disabled = !ready;
  if (!ready) reviewedInput.checked = false;
}

function renderGeminiReview(review) {
  geminiResult.replaceChildren();
  const summary = document.createElement("p");
  summary.className = "gemini-summary";
  summary.textContent = `Gemini 제안 (사람 확인 필요): ${review.summary}`;
  geminiResult.append(summary);
  if (!review.issues.length) {
    const empty = document.createElement("p");
    empty.className = "muted small";
    empty.textContent = "모델이 비교 이슈를 제안하지 않았습니다. 그래도 원본을 직접 확인하세요.";
    geminiResult.append(empty);
  }
  for (const [index, issue] of review.issues.entries()) {
    const proposal = document.createElement("label");
    proposal.className = "proposal";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.proposalIndex = String(index);
    checkbox.disabled = !issue.suggested_value || issue.field === "other";
    const body = document.createElement("span");
    body.className = "proposal-body";
    const field = document.createElement("strong");
    field.textContent = `확인할 항목: ${issue.field}`;
    const values = document.createElement("span");
    values.className = "proposal-values";
    values.textContent = `기존: ${issue.original_value ?? "없음"} → 제안: ${issue.suggested_value ?? "없음"}`;
    const reason = document.createElement("span");
    reason.className = "proposal-reason";
    reason.textContent = `이유: ${issue.reason}`;
    const evidence = document.createElement("span");
    evidence.className = "proposal-evidence";
    evidence.textContent = `원본 근거: ${issue.image_evidence}`;
    body.append(field, values, reason, evidence);
    proposal.append(checkbox, body);
    geminiResult.append(proposal);
  }
  if (review.issues.some((issue) => issue.suggested_value && issue.field !== "other")) {
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "secondary-button apply-proposals";
    apply.textContent = "선택한 제안 적용";
    apply.addEventListener("click", applySelectedProposals);
    geminiResult.append(apply);
  }
  geminiResult.classList.remove("hidden");
}

function applySelectedProposals() {
  const receipt = activeReceipt();
  if (!receipt?.gemini_review) return;
  const selected = [...geminiResult.querySelectorAll("[data-proposal-index]:checked")];
  for (const checkbox of selected) {
    const issue = receipt.gemini_review.issues[Number(checkbox.dataset.proposalIndex)];
    const value = issue.suggested_value?.trim();
    if (!value) continue;
    if (issue.field === "merchant") merchantInput.value = value;
    else if (issue.field === "date") dateInput.value = value;
    else if (issue.field === "total") totalInput.value = value;
    else if (issue.field === "item") addItemRow({ name: value, raw_text: issue.image_evidence });
  }
  if (!selected.length) return;
  markEdited();
  showStatus("선택한 Gemini 제안을 적용했습니다. 원본과 다시 대조하고 검토 상태를 확인하세요.");
}

async function requestGeminiReview() {
  const receipt = activeReceipt();
  if (!receipt || !originalFile || !geminiConsent.checked || !geminiKey.value.trim()) return;
  saveCurrentReceipt();
  const formData = new FormData();
  formData.append("file", originalFile, originalFile.name || "receipt.jpg");
  formData.append("ocr_text", receipt.ocr_text ?? "");
  formData.append("fields_json", JSON.stringify(receipt.fields));
  formData.append("arithmetic_json", JSON.stringify(receipt.arithmetic_check ?? {}));
  formData.append("consent", "true");
  const apiKey = geminiKey.value;
  geminiButton.disabled = true;
  geminiButton.textContent = "사진과 OCR을 대조하고 있습니다…";
  geminiResult.replaceChildren();
  geminiResult.classList.remove("hidden");
  try {
    const response = await fetch("/api/receipts/gemini", {
      method: "POST",
      headers: { "X-Gemini-Api-Key": apiKey },
      body: formData,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || "Gemini 검증에 실패했습니다.");
    receipt.gemini_review = result;
    renderGeminiReview(result);
    showStatus("Gemini 제안을 받았습니다. 원본을 확인하고 적용할 제안만 선택하세요.", "success");
  } catch (error) {
    geminiResult.textContent = error.message;
    showStatus("Gemini 검증에 실패했습니다. OCR 결과는 보존되어 있으며 다시 시도할 수 있습니다.", "error");
  } finally {
    geminiButton.textContent = "Gemini로 대조·검증";
    updateGeminiButton();
  }
}

function setReceipt(receipt) {
  changingFromServer = true;
  merchantInput.value = receipt.fields?.merchant ?? "";
  dateInput.value = receipt.fields?.date ?? "";
  totalInput.value = receipt.fields?.total ?? "";
  categoryInput.value = receipt.fields?.expense_category ?? "";
  itemsEditor.replaceChildren();
  for (const item of receipt.fields?.items ?? []) addItemRow(item);
  if (!receipt.fields?.items?.length) addItemRow();
  reviewedInput.checked = Boolean(receipt.reviewed);
  changingFromServer = false;
  updateReviewAvailability();
  renderWarnings(receipt.warnings ?? []);
  renderOcrLines(receipt.ocr_lines ?? []);
  amountCheck.textContent = receipt.arithmetic_check?.message ?? "품목 금액 입력 후 합계를 확인하세요.";
  amountCheck.className = `amount-check ${receipt.arithmetic_check?.status ?? ""}`;
  workspace.classList.remove("hidden");
  if (receipt.gemini_review) renderGeminiReview(receipt.gemini_review);
  else {
    geminiResult.replaceChildren();
    geminiResult.classList.add("hidden");
  }
  updateGeminiButton();
  exportButton.disabled = !receipt.reviewed;
}

function possibleDuplicate(receipt) {
  if (!receipt.fields?.merchant || !receipt.fields?.date || !receipt.fields?.total) return false;
  return receipts.some((other) => other.id !== receipt.id
    && other.fields?.merchant === receipt.fields.merchant
    && other.fields?.date === receipt.fields.date
    && other.fields?.total === receipt.fields.total);
}

function renderReceiptList() {
  receiptList.replaceChildren();
  receiptQueue.classList.toggle("hidden", receipts.length === 0);
  document.querySelector("#queue-count").textContent = `${receipts.length}건`;
  for (const receipt of receipts) {
    const row = document.createElement("div");
    row.className = "receipt-row";
    const select = document.createElement("button");
    select.type = "button";
    select.className = `receipt-select ${receipt.id === currentId ? "active" : ""}`;
    const label = document.createElement("span");
    label.className = "receipt-name";
    label.textContent = receipt.fields?.merchant || receipt.filename;
    const state = document.createElement("span");
    state.className = `receipt-state ${receipt.state === "failed" ? "failed" : receipt.reviewed ? "done" : ""}`;
    state.textContent = receipt.state === "processing" ? "OCR 처리 중" : receipt.state === "failed" ? "실패" : receipt.reviewed ? "검토 완료" : "검토 필요";
    select.append(label, state);
    select.addEventListener("click", () => selectReceipt(receipt.id));
    row.append(select);
    if (receipt.state === "failed") {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "retry-button";
      retry.textContent = "재시도";
      retry.disabled = processing;
      retry.addEventListener("click", () => void retryReceipt(receipt.id));
      row.append(retry);
    }
    receiptList.append(row);
    if (possibleDuplicate(receipt)) {
      const note = document.createElement("div");
      note.className = "duplicate-note";
      note.textContent = `중복 가능성: ${receipt.fields.merchant} · ${receipt.fields.date} · ${receipt.fields.total}원과 같은 값이 있습니다. 자동 병합하지 않습니다.`;
      receiptList.append(note);
    }
  }
  const reviewedCount = receipts.filter((receipt) => receipt.reviewed && receipt.state === "done").length;
  document.querySelector("#export-all").disabled = reviewedCount === 0;
  document.querySelector("#export-word").disabled = reviewedCount === 0;
  document.querySelector("#queue-count").textContent = `${receipts.length}건 · 완료 ${reviewedCount}건`;
}

function scheduleSummary() {
  clearTimeout(summaryTimer);
  summaryTimer = setTimeout(() => void refreshSummary(), 350);
}

async function refreshSummary() {
  if (!receipts.length) return;
  saveCurrentReceipt();
  try {
    const response = await fetch("/api/receipts/summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receipts: receipts.filter((receipt) => receipt.state === "done").map(payloadForExport) }),
    });
    if (!response.ok) throw new Error("집계를 불러오지 못했습니다.");
    const summary = await response.json();
    summaryPanel.replaceChildren();
    const heading = document.createElement("p");
    heading.className = "summary-header";
    heading.textContent = `검토 가능한 항목 ${summary.reviewed_count}건 · 합계 ${summary.total}원 · 미포함 ${summary.excluded_count}건`;
    const columns = document.createElement("div");
    columns.className = "summary-columns";
    for (const [title, data] of [["월별", summary.by_month], ["비용 구분별", summary.by_category]]) {
      const section = document.createElement("section");
      const label = document.createElement("h3");
      label.textContent = title;
      section.append(label);
      for (const [name, amount] of Object.entries(data)) {
        const line = document.createElement("p");
        line.textContent = `${name}: ${amount}원`;
        section.append(line);
      }
      if (!Object.keys(data).length) {
        const empty = document.createElement("p");
        empty.textContent = "표시할 내역 없음";
        section.append(empty);
      }
      columns.append(section);
    }
    summaryPanel.append(heading, columns);
    summaryPanel.classList.remove("hidden");
  } catch (error) {
    summaryPanel.textContent = error.message;
    summaryPanel.classList.remove("hidden");
  }
}

function selectReceipt(id) {
  saveCurrentReceipt();
  const receipt = receipts.find((candidate) => candidate.id === id);
  if (!receipt) return;
  currentId = id;
  setOriginalFile(receipt.file);
  setReceipt(receipt);
  renderReceiptList();
}

function makeReceipt(file) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    file,
    filename: file.name || "카메라 촬영 사진",
    state: "queued",
    reviewed: false,
    fields: { merchant: "", date: "", total: "", expense_category: "", items: [] },
    ocr_lines: [],
    ocr_text: "",
    warnings: [],
    arithmetic_check: {},
  };
}

async function runOcr(receipt) {
  receipt.state = "processing";
  renderReceiptList();
  const index = receipts.indexOf(receipt) + 1;
  showStatus(`${index}/${receipts.length} 처리 중: ${receipt.filename}. 첫 실행은 모델을 내려받을 수 있습니다.`);
  const formData = new FormData();
  formData.append("file", receipt.file, receipt.file.name || "receipt.jpg");
  try {
    const response = await fetch("/api/receipts/ocr", { method: "POST", body: formData });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || "OCR에 실패했습니다.");
    Object.assign(receipt, result, { state: "done", reviewed: false });
    receipt.warnings = result.warnings ?? [];
    currentId = receipt.id;
    setOriginalFile(receipt.file);
    setReceipt(receipt);
    showStatus(`${index}/${receipts.length} PaddleOCR 완료. 원본과 비교해 수정해 주세요.`, "success");
  } catch (error) {
    receipt.state = "failed";
    receipt.failure = error.message;
    showStatus(`${receipt.filename}: ${error.message} 원본은 유지됩니다. 실패 건을 다시 시도할 수 있습니다.`, "error");
  }
  renderReceiptList();
  scheduleSummary();
}

async function processFiles(files) {
  const validFiles = [];
  for (const file of files) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      showStatus(`${file.name}: JPG, PNG, WEBP 이미지만 올릴 수 있습니다.`, "error");
      continue;
    }
    if (file.size > 10 * 1024 * 1024) {
      showStatus(`${file.name}: 이미지는 10MB 이하만 올릴 수 있습니다.`, "error");
      continue;
    }
    validFiles.push(file);
  }
  if (!validFiles.length) return;
  if (processing) {
    showStatus("현재 대기열 처리가 끝난 뒤 사진을 추가해 주세요.", "error");
    return;
  }
  const batch = validFiles.map(makeReceipt);
  receipts.push(...batch);
  processing = true;
  renderReceiptList();
  for (const receipt of batch) await runOcr(receipt);
  processing = false;
  renderReceiptList();
  showStatus(`대기열 처리 완료: ${batch.filter((receipt) => receipt.state === "done").length}/${batch.length}장 성공.`, "success");
}

async function retryReceipt(id) {
  if (processing) return;
  const receipt = receipts.find((candidate) => candidate.id === id);
  if (!receipt) return;
  processing = true;
  await runOcr(receipt);
  processing = false;
  renderReceiptList();
}

function updateAmountView(result) {
  amountCheck.textContent = result.message;
  amountCheck.className = `amount-check ${result.status}`;
}

async function checkAmounts() {
  const checkingId = currentId;
  if (!checkingId) return;
  try {
    const response = await fetch("/api/receipts/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(currentPayload()),
    });
    if (!response.ok) throw new Error("합계를 확인하지 못했습니다.");
    const result = await response.json();
    const receipt = receipts.find((candidate) => candidate.id === checkingId);
    if (receipt) receipt.arithmetic_check = result;
    if (currentId === checkingId) updateAmountView(result);
    scheduleSummary();
  } catch (error) {
    amountCheck.textContent = error.message;
    amountCheck.className = "amount-check needs_review";
  }
}

function markEdited() {
  if (changingFromServer) return;
  const receipt = activeReceipt();
  if (!receipt) return;
  reviewedInput.checked = false;
  receipt.reviewed = false;
  updateReviewAvailability();
  exportButton.disabled = true;
  document.querySelector("#review-help").textContent = "값을 수정했습니다. 원본을 다시 확인하고 검토 완료에 체크하세요.";
  receipt.fields = currentPayload().fields;
  renderReceiptList();
  void checkAmounts();
}

async function downloadReport(endpoint, filename) {
  saveCurrentReceipt();
  const completed = receipts.filter((receipt) => receipt.state === "done");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ receipts: completed.map(payloadForExport) }),
  });
  if (!response.ok) throw new Error("파일을 만들지 못했습니다.");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadActiveReceipt() {
  const receipt = activeReceipt();
  if (!receipt?.reviewed) return;
  try {
    saveCurrentReceipt();
    const response = await fetch("/api/receipts/export.csv", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receipts: [payloadForExport(receipt)] }),
    });
    if (!response.ok) throw new Error("CSV를 만들지 못했습니다.");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = "receipt.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showStatus("검토 완료 내역을 CSV로 저장했습니다.", "success");
  } catch (error) {
    showStatus(error.message, "error");
  }
}

async function stopCamera() {
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) track.stop();
    cameraStream = null;
  }
  cameraVideo.srcObject = null;
  cameraPanel.classList.add("hidden");
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showStatus("이 브라우저는 카메라 촬영을 지원하지 않습니다.", "error");
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    cameraVideo.srcObject = cameraStream;
    cameraPanel.classList.remove("hidden");
    await cameraVideo.play();
  } catch (error) {
    await stopCamera();
    showStatus(`카메라를 열 수 없습니다: ${error.name === "NotAllowedError" ? "브라우저 카메라 권한을 허용하세요." : "카메라 장치와 연결을 확인하세요."}`, "error");
  }
}

async function captureCamera() {
  if (!cameraStream || !cameraVideo.videoWidth) return;
  const canvas = document.createElement("canvas");
  canvas.width = cameraVideo.videoWidth;
  canvas.height = cameraVideo.videoHeight;
  canvas.getContext("2d").drawImage(cameraVideo, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  await stopCamera();
  if (!blob) {
    showStatus("카메라 이미지를 만들지 못했습니다. 다시 촬영하세요.", "error");
    return;
  }
  await processFiles([new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" })]);
}

fileInput.addEventListener("change", () => {
  const files = [...(fileInput.files ?? [])];
  fileInput.value = "";
  void processFiles(files);
});
for (const eventName of ["dragenter", "dragover"]) {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("drag-over");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.remove("drag-over");
  });
}
dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  void processFiles([...(event.dataTransfer?.files ?? [])]);
});
document.querySelector("#zoom-in").addEventListener("click", () => { zoom = Math.min(zoom + 0.15, 2.5); updatePreviewTransform(); });
document.querySelector("#zoom-out").addEventListener("click", () => { zoom = Math.max(zoom - 0.15, 0.5); updatePreviewTransform(); });
document.querySelector("#rotate").addEventListener("click", () => { rotation = (rotation + 90) % 360; updatePreviewTransform(); });
for (const input of [merchantInput, dateInput, totalInput, categoryInput]) {
  input.addEventListener("input", markEdited);
  input.addEventListener("change", markEdited);
}
document.querySelector("#add-item").addEventListener("click", () => {
  addItemRow();
  markEdited();
});
reviewedInput.addEventListener("change", () => {
  if (reviewedInput.disabled) return;
  const receipt = activeReceipt();
  if (receipt) receipt.reviewed = reviewedInput.checked;
  exportButton.disabled = !reviewedInput.checked;
  document.querySelector("#review-help").textContent = reviewedInput.checked
    ? "검토 완료 건만 내보내기에 포함됩니다."
    : "수정이 끝나면 검토 완료에 체크하세요.";
  saveCurrentReceipt();
  renderReceiptList();
  scheduleSummary();
});
geminiKey.addEventListener("input", updateGeminiButton);
geminiConsent.addEventListener("change", updateGeminiButton);
document.querySelector("#toggle-key").addEventListener("click", () => {
  geminiKey.type = geminiKey.type === "password" ? "text" : "password";
});
document.querySelector("#clear-key").addEventListener("click", () => {
  geminiKey.value = "";
  updateGeminiButton();
});
geminiButton.addEventListener("click", () => void requestGeminiReview());
exportButton.addEventListener("click", () => void downloadActiveReceipt());
document.querySelector("#export-all").addEventListener("click", async () => {
  try {
    await downloadReport("/api/receipts/export.csv", "receipts.csv");
    showStatus("검토 완료 내역을 CSV로 저장했습니다.", "success");
  } catch (error) {
    showStatus(error.message, "error");
  }
});
document.querySelector("#export-word").addEventListener("click", async () => {
  try {
    await downloadReport("/api/receipts/export.docx", "expense-report.docx");
    showStatus("검토 완료 내역으로 Word 보고서를 저장했습니다.", "success");
  } catch (error) {
    showStatus(error.message, "error");
  }
});
document.querySelector("#camera-start").addEventListener("click", () => void startCamera());
document.querySelector("#camera-close").addEventListener("click", () => void stopCamera());
document.querySelector("#camera-capture").addEventListener("click", () => void captureCamera());

window.addEventListener("beforeunload", () => {
  if (originalObjectUrl) URL.revokeObjectURL(originalObjectUrl);
  geminiKey.value = "";
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) track.stop();
  }
});
