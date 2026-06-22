document.addEventListener("DOMContentLoaded", async function () {
  let currentStepIndex = 0;
  const steps = document.querySelectorAll(".step");
  const container = document.getElementById("questionContainer");
  const sectionTitle = document.getElementById("sectionTitle");
  const flowId = document.getElementById("flowMeta").dataset.flowid;
  const statuscode = document.getElementById("flowMeta").dataset.applicationstatuscode;
  const loader = document.getElementById("loader");
  const nextBtn = document.getElementById("nextBtn");
  const backBtn = document.getElementById("backBtn");
  const submitBtn = document.getElementById("submitBtn");
  const applicationTitle = document.title;

  const contactId = document.getElementById("contactId").value;
  const urlParams = new URLSearchParams(window.location.search);
  const applicationId = urlParams.get("applicationid"); // Edit
  const isEditMode = !!applicationId; // Edit
  const isReadOnly = isEditMode && statuscode != 1; // Draft and Submitted
  let sectionId = null;
  console.log("Mode:", isEditMode ? "Edit" : "Create");
  console.log("Application ID:", applicationId);

  const questionsCache = new Map();// to cache already rendered question
  const questionsMetaStore = new Map();
  const answersStore = new Map();// to store answer
  const fileAnnotationsMap = new Map(); // Map to track annotation IDs for files
  let submissionId = applicationId || null;
  if (isEditMode) {
    await loadExistingApplication();
  }
  if (steps.length) {
    await activateStep(steps[currentStepIndex]);
  }

  steps.forEach((step, index) => {
    step.style.cursor = "pointer";

    step.addEventListener("click", async function () {
      await goToStep(index);
    });
  });

  // store question in cache and avoid api calls
  function cacheKey(sectionId) {
    return `${flowId}:${sectionId}`;
  }
  // show loader
  function setLoading(isLoading) {
    loader.classList.toggle("d-none", !isLoading);
    nextBtn.disabled = isLoading || currentStepIndex === steps.length - 1;
    backBtn.disabled = isLoading || currentStepIndex === 0;
  }
  // Button Accessibility
  function updateButtons() {
    const isFirst = currentStepIndex === 0;
    const isLast = currentStepIndex === steps.length - 1;
    backBtn.disabled = isFirst;
    nextBtn.disabled = isLast;
    submitBtn.disabled = !isLast;
    if (isEditMode && !isReadOnly) {
      submitBtn.disabled = false;
    }
    if (isReadOnly) {
      submitBtn.disabled = true;
      document.getElementById("printFormApplicationBtn").style.display="block";
    }
  }
  // activate steps
  async function activateStep(step) {
    const currentIndex = [...steps].indexOf(step);
    steps.forEach((s, index) => {
      const circle = s.querySelector(".circle");
      if (index <= currentIndex) {
        s.classList.add("active");
        if (circle) circle.classList.add("active");
      } else {
        s.classList.remove("active");
        if (circle) circle.classList.remove("active");
      }
    });
    sectionId = step.dataset.section;
    const title = step.dataset.title;
    sectionTitle.innerText = title || "";
    const key = cacheKey(sectionId);
    if (questionsCache.has(key)) {
      setLoading(false);
      renderQuestions(questionsCache.get(key));
      return;
    }
    await loadQuestions(sectionId, flowId);
    updateButtons();
  }
  // load the questions using portal api
  async function loadQuestions(sectionId, flowId) {
    container.innerHTML = "";
    try {
      setLoading(true);
      const result = await fetch(
        `get-portal-data?flowId=${flowId}&sectionId=${sectionId}`
      );
      const response = await result.text();
      const data = JSON.parse(response.trim());
      questionsCache.set(cacheKey(sectionId), data.value);
      renderQuestions(data.value);
    } catch (e) {
      container.innerHTML = `<div class="alert alert-danger">Failed to load questions.</div>`;
      console.error(e);
    } finally {
      setLoading(false);
    }
  }
  // render the question based on the subsection on UI
  function renderQuestions(items) {
    container.innerHTML = "";
    const renderedFileQuestionIds = [];
    const grouped = {};
    items.forEach((item) => {
      const subsection = item["HSS.lpi_subsectiontitle"];
      const question = {
        questionid: item["QF.lpi_questionframework1id"],
        body: item["QF.lpi_questionbody"],
        answerdatatype: item["QF.lpi_answerdatatype"],
        allowedfiletype: item["QF.lpi_allowedfiletypes"],
        picklistOptions: item["QF.lpi_optionsforpicklist"],
        isrequired: item["QF.lpi_required"],
        checkboxOptions: item["QF.lpi_optionforcheckboxgroup"],
        hasError: item["QF.lpi_haserror"],
        errorMessage: item["QF.lpi_errormessage"],
        tableConfig: item["QF.lpi_tableschema"],
        
      };
      questionsMetaStore.set(question.questionid, {
        hasError: question.hasError,
        errorMessage: question.errorMessage,
        isRequired: question.isrequired,
        minCharacters: item["QF.lpi_minnumberofcharacters"],
        maxCharacters: item["QF.lpi_maxnumberofcharacters"],
        minNumber: item["QF.lpi_minnumber"],
        maxNumber: item["QF.lpi_maxnumber"],
        dataType: question.answerdatatype,
      });
      if (!grouped[subsection]) {
        grouped[subsection] = [];
      }
      grouped[subsection].push(question);
    });
    Object.keys(grouped).forEach((subsection) => {
      const questionsHtml = grouped[subsection]
        .map((q) => {
          if (q.answerdatatype === "File") {
            renderedFileQuestionIds.push(q.questionid);
          }
          return `
  <div class="mb-3 question-block" data-question-block-id="${q.questionid
            }" data-required="${q.isrequired}">
    <label class="form-label">
      ${q.body} ${q.isrequired ? '<span class="text-danger">*</span>' : ""}
    </label>
    ${generateInputField(q)}
    <div class="text-danger small d-none" data-error-for="${q.questionid}"></div>
  </div>
`;
        })
        .join("");
      container.innerHTML += `
        <div class="subsection-card mb-4 p-3 border rounded">
          <h4 class="mt-3">${subsection}</h4>
          ${questionsHtml}
        </div>`;

      renderedFileQuestionIds.forEach((id) =>
        bindFilePreviewWithAttachmentSupport(id, container)
      );
    });
    attachCheckboxListeners();
    restoreAnswers();

    // Add real-time validation for Text and TextArea
    const textInputs = container.querySelectorAll(
      'input[data-datatype="Text"], textarea[data-datatype="TextArea"]'
    );

    textInputs.forEach((input) => {
      const questionId = input.dataset.questionid;
      const meta = questionsMetaStore.get(questionId) || {};
      const countEl = container.querySelector(`#char-count-${questionId}`);
      const errorEl = container.querySelector(`[data-error-for="${questionId}"]`);

      const updateCharCount = () => {
      const charCount = input.value.length;
      const minChars = meta.minCharacters;
      const maxChars = meta.maxCharacters;

      // Always show character count
      let countText = `${charCount} characters`;
      if (maxChars) countText += ` / ${maxChars} max`;
      if (countEl) countEl.textContent = countText;

      // Only validate if field has content (1+ characters)
      if (input.value.length > 0) {
        const validation = validateCharacterCount(
          input.value,
          minChars,
          maxChars,
          meta
        );

        if (errorEl) {
          if (!validation.isValid) {
            errorEl.textContent = validation.message;
            errorEl.classList.remove("d-none");
            errorEl.classList.add("text-danger"); // RED for validation errors
            errorEl.classList.remove("text-warning");
          } else {
            errorEl.textContent = "";
            errorEl.classList.add("d-none");
            errorEl.classList.remove("text-danger", "text-warning");
          }
        }
      } else {
        // Clear error if field becomes empty
        if (errorEl) {
          errorEl.textContent = "";
          errorEl.classList.add("d-none");
          errorEl.classList.remove("text-danger", "text-warning");
        }
      }
    };

    input.addEventListener("input", updateCharCount);
    input.addEventListener("blur", updateCharCount);
    input.addEventListener("change", updateCharCount);

    });

    // Add real-time validation for Number and Decimal fields
    const numberInputs = container.querySelectorAll(
      'input[data-datatype="Number"], input[data-datatype="Decimal"]'
    );

    numberInputs.forEach((input) => {
      const questionId = input.dataset.questionid;
      const meta = questionsMetaStore.get(questionId) || {};
      const errorEl = container.querySelector(`[data-error-for="${questionId}"]`);

      const updateNumberValidation = () => {
        // Only validate if field has content
        if (input.value.length > 0) {
          const validation = validateNumberRange(
            input.value,
            meta.minNumber,
            meta.maxNumber,
            meta
          );

          if (errorEl) {
            if (!validation.isValid) {
              errorEl.textContent = validation.message;
              errorEl.classList.remove("d-none");
              errorEl.classList.add("text-danger"); // RED for validation errors
              errorEl.classList.remove("text-warning");
            } else {
              errorEl.textContent = "";
              errorEl.classList.add("d-none");
              errorEl.classList.remove("text-danger", "text-warning");
            }
          }
        } else {
          // Clear error if field becomes empty
          if (errorEl) {
            errorEl.textContent = "";
            errorEl.classList.add("d-none");
            errorEl.classList.remove("text-danger", "text-warning");
          }
        }
      };

      input.addEventListener("input", updateNumberValidation);
      input.addEventListener("blur", updateNumberValidation);
      input.addEventListener("change", updateNumberValidation);
    });

    if (isReadOnly) {
      container
        .querySelectorAll(
          "input,textarea,select,button.add-row,button.remove-row"
        )
        .forEach((element) => {
          element.disabled = true;
        });
    }
  }
  // Document-level event delegation for delete file buttons
  document.addEventListener("click", function (e) {
    // Check if the clicked element is a delete file button
    const deleteBtn = e.target.closest("[id^='file-delete-btn-']");
    if (!deleteBtn) return;

    e.preventDefault();
    e.stopPropagation();

    // Extract questionId from button ID
    const questionId = deleteBtn.id.replace("file-delete-btn-", "");

    console.log("Delete button clicked for questionId:", questionId);

    // Get all relevant elements
    const input = container.querySelector(
      `input[type="file"][data-questionid="${questionId}"]`
    );
    const textEl = container.querySelector(`#file-preview-text-${questionId}`);
    const previewBtn = container.querySelector(`#file-preview-btn-${questionId}`);

    if (!input || !textEl || !previewBtn) {
      console.log("Required elements not found");
      return;
    }

    // Check if there's a newly selected file
    const hasNewFile = input.files && input.files.length > 0;
    const answerData = answersStore.get(questionId);
    const existingFileData = answerData?.fileData || null;

    console.log("State:", { hasNewFile, hasExistingFile: !!existingFileData, isEditMode, isReadOnly });

    if (hasNewFile) {
      // Delete newly selected file (works in CREATE or EDIT mode)
      if (!confirm("Delete this attachment? This action cannot be undone.")) return;

      console.log("Deleting newly selected file");
      input.value = "";

      // Update answersStore
      const currentData = answersStore.get(questionId);
      if (currentData) {
        answersStore.set(questionId, {
          ...currentData,
          fileData: null,
          isNewFile: false,
          answerValue: "",
        });
      }

      // Update UI
      if (existingFileData) {
        textEl.textContent = `Current: ${existingFileData.fileName}`;
        previewBtn.classList.remove("d-none");
        if (!isReadOnly) {
          deleteBtn.classList.remove("d-none");
        }
      } else {
        textEl.textContent = "No file selected";
        previewBtn.classList.add("d-none");
        deleteBtn.classList.add("d-none");
      }

      // Close modal if open
      const modalEl = document.getElementById("filePreviewModal");
      if (modalEl) {
        const modalInstance = bootstrap.Modal.getInstance(modalEl);
        if (modalInstance) modalInstance.hide();
      }
    } else if (existingFileData) {
      // Existing file from database
      if (isReadOnly) {
        console.log("Cannot delete - application is read-only");
        return;
      }

      // Confirm deletion
      if (!confirm("Delete this attachment? This action cannot be undone.")) return;

      // In CREATE mode: User is trying to delete a file they created in this session (from answersStore)
      // In EDIT mode: User is trying to delete a file from the database

      console.log("Deleting existing file");

      // Update answersStore
      const currentData = answersStore.get(questionId);
      answersStore.set(questionId, {
        ...currentData,
        fileData: null,
        isNewFile: false,
        answerValue: "",
      });

      // Mark annotation for deletion (only relevant in edit mode)
      if (isEditMode) {
        const existingAnnotationId = fileAnnotationsMap.get(questionId);
        if (existingAnnotationId && existingAnnotationId !== "DELETE") {
          fileAnnotationsMap.set(questionId, existingAnnotationId);
        }
      }

      // Update UI
      textEl.textContent = "No file selected";
      previewBtn.classList.add("d-none");
      deleteBtn.classList.add("d-none");

      // Close modal if open
      const modalEl = document.getElementById("filePreviewModal");
      if (modalEl) {
        const modalInstance = bootstrap.Modal.getInstance(modalEl);
        if (modalInstance) modalInstance.hide();
      }
    } else {
      console.log("Delete action not allowed - no file to delete");
    }
  });
  // Function to generate input field HTML based on answer data type
  function generateInputField(question) {
    const questionId = question.questionid;
    const dataType = question.answerdatatype;
    const picklistOptions = question.picklistOptions;
    const checkboxOptions = question.checkboxOptions;
    switch (dataType) {
      case "Text":
        return `<div>
          <input type="text" class="form-control" data-questionid="${questionId}" data-datatype="${dataType}" />
        </div>`;
      case "TextArea":
        return `<div>
          <textarea class="form-control" rows="4" data-questionid="${questionId}" data-datatype="${dataType}"></textarea>
        </div>`;
      case "Number":
        return `<input type="number" class="form-control" data-questionid="${questionId}" data-datatype="${dataType}" />`;
      case "Decimal":
        return `<input type="number" step="0.01" class="form-control" data-questionid="${questionId}" data-datatype="${dataType}" />`;
      case "Email":
        return `<input type="email" class="form-control" data-questionid="${questionId}" data-datatype="${dataType}" />`;
      case "Telephone":
        return `<input type="tel" class="form-control" data-questionid="${questionId}" data-datatype="${dataType}" />`;
      case "URL":
        return `<input type="url" class="form-control" data-questionid="${questionId}" placeholder="https://example.com" data-datatype="${dataType}" />`;
      case "Date":
        return `<input type="date" class="form-control" data-questionid="${questionId}" data-datatype="${dataType}" />`;
      case "Time":
        return `<input type="time" class="form-control" data-questionid="${questionId}" data-datatype="${dataType}" />`;
      case "Datetime":
        return `<input type="datetime-local" class="form-control" data-questionid="${questionId}" data-datatype="${dataType}"/>`;
      case "Range":
        return `
          <div class="d-flex align-items-center gap-3">
            <input type="range" class="form-range flex-grow-1" min="0" max="100" data-questionid="${questionId}" data-datatype="${dataType}" />
            <span class="badge bg-secondary" id="range-value-${questionId}">50</span>
          </div>`;
      case "Checkbox":
        return `
    <div>
      <div class="form-check form-check-inline">
        <input type="checkbox" class="form-check-input" data-group="${questionId}" value="yes" data-datatype="${dataType}" />
        <label class="form-check-label">Yes</label>
      </div>
      <div class="form-check form-check-inline">
        <input type="checkbox" class="form-check-input" data-group="${questionId}" value="no" data-datatype="${dataType}" />
        <label class="form-check-label">No</label>
      </div>
    </div>`;
      case "CheckboxGroup": {
        const optionsList = (question.checkboxOptions || "")
          .split(",")
          .map((opt) => opt.trim())
          .filter(Boolean);
        return `
    <div>
      ${optionsList
            .map(
              (opt, index) => `
        <div class="form-check">
          <input
            type="checkbox"
            class="form-check-input"
            id="${questionId}_${index}"
            data-group="${questionId}"
            value="${opt}"
            data-datatype="${dataType}" />
          <label class="form-check-label" for="${questionId}_${index}">${opt}</label>
        </div>
      `).join("")}
    </div>`;
      }
      case "Radio":
        return `
          <div>
            <div class="form-check">
              <input type="radio" class="form-check-input" data-group="${questionId}" value="option1" data-datatype="${dataType}" />
              <label class="form-check-label">Option 1</label>
            </div>
            <div class="form-check">
              <input type="radio" class="form-check-input" data-group="${questionId}" value="option2" data-datatype="${dataType}"  />
              <label class="form-check-label">Option 2</label>
            </div>
            <div class="form-check">
              <input type="radio" class="form-check-input" data-group="${questionId}" value="option3"  data-datatype="${dataType}"/>
              <label class="form-check-label">Option 3</label>
            </div>
          </div>`;
      case "Picklist":
        let options = `<option value="" data-datatype="${dataType}">-- Select an option --</option>`;
        if (picklistOptions) {
          const optionsList = picklistOptions
            .split(",")
            .map((opt) => opt.trim());
          options += optionsList
            .map(
              (opt) =>
                `<option value="${opt}" data-datatype="${dataType}">${opt}</option>`
            ).join("");
        }
        return `
    <select class="form-select" data-questionid="${questionId}" data-datatype="${dataType}">
      ${options}
    </select>`;
      case "Table":
        return renderTableQuestion(question);
      case "File": {
        const acceptValue = getFileAcceptValue(question);
        return `
    <div>
      <input
        type="file"
        class="form-control"
        data-questionid="${questionId}"
        data-datatype="${dataType}"
        ${acceptValue ? `accept="${acceptValue}"` : ""}
      />
      <div class="small text-muted mt-2" id="file-preview-text-${questionId}">No file selected</div>
      <div class="d-flex gap-2 mt-2">
        <button
          type="button"
          class="btn btn-sm btn-outline-primary d-none"
          id="file-preview-btn-${questionId}">
          Preview file
        </button>
        <button
          type="button"
          class="btn btn-sm btn-outline-danger d-none"
          id="file-delete-btn-${questionId}">
          Delete file
        </button>
      </div>
    </div>`;
      }
      case "HTML":
      default:
        return "";
    }
  }
  // table functionality
  function renderTableQuestion(q) {
    // const parsed = JSON.parse(q.tableConfig || '{"columns":[]}');
    const columns = q.tableConfig.columns || [];
    const tbodyId = `tbody-${q.questionid}`;
    const headerHtml = columns
      .map((c) => `<th>${c.label || c.key || ""}</th>`)
      .join("");
    const rowsHtml = Array.from({ length: 2 }, (_, i) =>
      renderTableRow(q.questionid, columns, i)
    ).join("");
    return `
    <div class="table-question">
      <div class="table-responsive">
        <table class="table table-bordered align-middle">
          <thead><tr>${headerHtml}</tr></thead>
          <tbody id="${tbodyId}">${rowsHtml}</tbody>
        </table>
      </div>
      <div class="d-flex gap-2">
        <button type="button" class="btn btn-sm btn-outline-primary add-row" data-qid="${q.questionid}">
          Add Row
        </button>
        <button type="button" class="btn btn-sm btn-outline-danger remove-row" data-qid="${q.questionid}">
          Remove Row
        </button>
      </div>
    </div>
  `;
  }
  function renderTableRow(questionId, columns, rowIndex) {
    return `
    <tr data-rowindex="${rowIndex}">
      ${columns
        .map((col) => `<td>${renderTableCell(questionId, rowIndex, col)}</td>`)
        .join("")}
    </tr>
  `;
  }
  function renderTableCell(questionId, rowIndex, col, childId = "") {
    const attrs = `class="form-control"
    data-questionid="${questionId}"
    data-datatype="Table"
    data-rowindex="${rowIndex}"
    data-columnkey="${col.key || ""}"
     data-childid="${childId}"`;
    switch (col.type) {
      case "Date":
        return `<input style="font-size: 14px;" type="date"  ${attrs}>`;
      case "Number":
        return `<input style="font-size: 14px;" type="number" ${attrs}>`;
      case "Decimal":
        return `<input style="font-size: 14px;" type="number" step="0.01" ${attrs}>`;
      case "Picklist": {
        let options = `<option value="">-- Select an option --</option>`;
        if (col.options) {
          const optionMarkup = col.options
            .split(",")
            .map((opt) => opt.trim());
          options += optionMarkup
            .map(
              (opt) =>
                `<option value="${opt}">${opt}</option>`
            ).join("");
        }
        return `<select style="font-size: 14px;" ${attrs}>
        ${options}
      </select>`;
      }
      default:
        return `<input style="font-size: 14px;" type="text" ${attrs}>`;
    }

  }
  document.addEventListener("click", (e) => {
    const removeBtn = e.target.closest(".remove-row");
    if (removeBtn) {
      const qid = removeBtn.dataset.qid;
      const tbody = document.getElementById(`tbody-${qid}`);
      if (!tbody) return;
      const row = tbody.rows[tbody.rows.length - 1];
      const inputs = row.querySelectorAll(
        `[data-questionid="${qid}"][data-datatype="Table"]`
      );
      for (const input of inputs) {
        const key =
          `${qid}_${input.dataset.rowindex}_${input.dataset.columnkey}`;
        const existing = answersStore.get(key);
        if (existing?.answerId) {
          existing.isDeleted = true;
          answersStore.set(key, existing);
        } else {
          answersStore.delete(key);
        }
      }
      tbody.deleteRow(tbody.rows.length - 1);
      return;
    }
    const btn = e.target.closest(".add-row");
    if (!btn) return;
    const qid = btn.dataset.qid;
    const tbody = document.getElementById(`tbody-${qid}`);
    if (!tbody) return;
    const key = cacheKey(sectionId);
    if (questionsCache.has(key)) {
      const items = questionsCache.get(key) || [];
      const item = items.find(
        (x) => String(x["QF.lpi_questionframework1id"]) === String(qid)
      );
      if (!item) return;
      const tableConfig = item["QF.lpi_tableschema"];
      const columns = (tableConfig || '{"columns":[]}').columns || [];
      tbody.insertAdjacentHTML(
        "beforeend",
        renderTableRow(qid, columns, tbody.rows.length)
      );
    }
  });
  // table functionality
  function getFileAcceptValue(fileType) {
    const fileCategory = fileType;
    switch (fileCategory) {
      case "Images":
        return "image/*";
      case "Audio":
        return "audio/*";
      case "Video":
        return "video/*";
      case "PDF":
        return ".pdf,application/pdf";
      case "Document (Microsoft Office)":
        return ".doc,.docx,.xls,.xlsx,.ppt,.pptx";
      case "All":
      default:
        return "";
    }
  }
  function attachCheckboxListeners() {
    // Get all checkboxes with data-group attribute
    const checkboxes = container.querySelectorAll(
      'input[type="checkbox"][data-group]'
    );
    checkboxes.forEach((checkbox) => {
      checkbox.addEventListener("change", function () {
        if (this.checked) {
          const group = this.getAttribute("data-group");
          const dataType = this.getAttribute("data-datatype");
          if (dataType === "Checkbox") {
            // Uncheck all other checkboxes in the same group
            const otherCheckboxes = container.querySelectorAll(
              `input[type="checkbox"][data-group="${group}"]`
            );
            otherCheckboxes.forEach((other) => {
              if (other !== this) {
                other.checked = false;
              }
            });
          }
        }
      });
    });
  }
  // Collect answers from all inputs in the current step
  async function collectAnswers() {
    const inputs = container.querySelectorAll(
      "[data-questionid], [data-group]"
    );
    const handledQuestions = new Set();
    const fileUploadPromises = [];

    inputs.forEach((input) => {
      const questionId = input.dataset.questionid || input.dataset.group;
      const dataType = input.dataset.datatype;
      if (!questionId || handledQuestions.has(questionId)) return;
      let answerValue = null;

      if (dataType === "Table") {
        const tableInputs = container.querySelectorAll(
          `[data-questionid="${questionId}"][data-datatype="Table"]`
        );
        tableInputs.forEach((input) => {
          const value = (input.value || "").trim();
          if (!value) return;
          const key = `${questionId}_${input.dataset.rowindex}_${input.dataset.columnkey}`;
          const existing = answersStore.get(key) || {};
          answersStore.set(key, {
            questionId,
            answerId: existing.answerId || null,
            dataType,
            rowNumber: Number(input.dataset.rowindex),
            columnName: input.dataset.columnkey,
            answerValue: value,
            originalValue: existing.originalValue,
          });
        });
        handledQuestions.add(questionId);
        return;
      }
      switch (input.type) {
        case "checkbox": {
          const checkboxes = container.querySelectorAll(
            `input[data-group="${questionId}"]:checked`
          );
          answerValue = Array.from(checkboxes)
            .map((cb) => cb.value)
            .join(",");
          break;
        }
        case "radio": {
          const selectedRadio = container.querySelector(
            `input[data-group="${questionId}"]:checked`
          );
          answerValue = selectedRadio ? selectedRadio.value : null;
          break;
        }
        case "file": {
          const fileInput = input;
          const existingAnswer = answersStore.get(questionId);

          if (fileInput.files && fileInput.files.length > 0) {
            const file = fileInput.files[0];
            fileUploadPromises.push(
              (async () => {
                const base64Content = await fileToBase64(file);
                answersStore.set(questionId, {
                  questionId,
                  dataType,
                  answerId: existingAnswer?.answerId || null,
                  answerValue: file.name,
                  originalValue: file.name,
                  fileData: {
                    fileName: file.name,
                    fileSize: file.size,
                    fileType: file.type,
                    base64Content: base64Content,
                  },
                  isNewFile: true,
                });
              })()
            );
          } else if (existingAnswer && !existingAnswer.isNewFile) {
            // No new file selected, but there's an existing file - keep it as is
            // Don't mark as isNewFile if nothing changed
          }
          handledQuestions.add(questionId);
          return;
        }
        default:
          answerValue = input.value;
          break;
      }

      if (
        answerValue !== "" &&
        answerValue !== undefined &&
        answerValue !== null
      ) {
        const existingAnswer = answersStore.get(questionId);
        if (existingAnswer) {
          answersStore.set(questionId, {
            ...existingAnswer,
            answerValue,
          });
        } else {
          answersStore.set(questionId, {
            questionId,
            dataType,
            answerId: null,
            answerValue,
            originalValue: answerValue,
          });
        }
      }
      handledQuestions.add(questionId);
    });

    await Promise.all(fileUploadPromises);
    console.log("Answers collected:", answersStore);
    console.log("Total answers:", answersStore.size);
    return answersStore.size;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const base64String = reader.result.split(",")[1];
        resolve(base64String);
      };
      reader.onerror = (error) => reject(error);
      reader.readAsDataURL(file);
    });
  }
  // Create new application for the user
  async function createApplication() {
    const token = await getRequestVerificationToken();
    const payload = {
      "lpi_FunctionalFlow@odata.bind": `/lpi_functionalflow1s(${flowId})`,
      "lpi_Contact@odata.bind": `/contacts(${contactId})`,
      "lpi_applicationtitle": applicationTitle,
      statuscode: 1,
    };
    const res = await fetch("/_api/lpi_applications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        __RequestVerificationToken: token,
      },
      body: JSON.stringify(payload),
    });
    console.log(res);
    return res.headers.get("entityid");
  }

  async function createFileAnnotation(userResponseId, questionId, fileData) {
    try {
      const token = await getRequestVerificationToken();

      const annotationPayload = {
        "objectid_lpi_userresponse@odata.bind": `/lpi_userresponses(${userResponseId})`,
        objecttypecode: "lpi_userresponse",
        subject: `File Upload - Question ${questionId}`,
        notetext: `File: ${fileData.fileName} (${fileData.fileSize} bytes)`,
        filename: fileData.fileName,
        documentbody: fileData.base64Content,
        mimetype: fileData.fileType,
      };

      console.log("Creating annotation for userresponse:", userResponseId);

      const response = await fetch("/_api/annotations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          __RequestVerificationToken: token,
        },
        body: JSON.stringify(annotationPayload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("Annotation creation failed:", errorText);
        return null;
      }

      let data;
      try {
        data = await response.json();
        console.log("Annotation created successfully:", data.annotationid);
        return data.annotationid;
      } catch (parseError) {
        console.log("Annotation created but no response body");
        return null;
      }
    } catch (error) {
      console.error("Error creating annotation:", error);
      return null;
    }
  }

  async function updateFileAnnotation(annotationId, fileData) {
    try {
      const token = await getRequestVerificationToken();

      const updatePayload = {
        filename: fileData.fileName,
        documentbody: fileData.base64Content,
        mimetype: fileData.fileType,
        notetext: `File: ${fileData.fileName} (Updated)`,
      };

      console.log("Updating annotation:", annotationId);

      const response = await fetch(`/_api/annotations(${annotationId})`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          __RequestVerificationToken: token,
          "If-Match": "*",
        },
        body: JSON.stringify(updatePayload),
      });

      if (!response.ok) {
        console.error("Annotation update failed:", response.status);
        return false;
      }

      console.log("Annotation updated successfully");
      return true;
    } catch (error) {
      console.error("Error updating annotation:", error);
      return false;
    }
  }

  async function deleteFileAnnotation(annotationId) {
    try {
      const token = await getRequestVerificationToken();

      console.log("Deleting annotation:", annotationId);

      const response = await fetch(`/_api/annotations(${annotationId})`, {
        method: "DELETE",
        headers: {
          __RequestVerificationToken: token,
          "If-Match": "*",
        },
      });

      if (!response.ok) {
        console.error("Annotation deletion failed:", response.status);
        return false;
      }

      console.log("Annotation deleted successfully");
      return true;
    } catch (error) {
      console.error("Error deleting annotation:", error);
      return false;
    }
  }

  async function fetchAnnotationsForUserResponse(userResponseId) {
    try {
      console.log("Fetching annotations for:", userResponseId);
      const url = `/_api/annotations?$filter=_objectid_value%20eq%20'${userResponseId}'`;

      const response = await fetch(url, {
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        console.log("No annotations found, status:", response.status);
        return [];
      }

      const data = await response.json();
      console.log("Annotations found:", data.value?.length || 0);
      return data.value || [];
    } catch (error) {
      console.error("Error fetching annotations:", error);
      return [];
    }
  }
  // Load Existing Applications
  async function loadExistingApplication() {
    if (!isEditMode || !applicationId) return;
    try {
      setLoading(true);
      console.log("Loading existing application data...");

      const fetchXml = `<fetch><entity name="lpi_userresponse"><attribute name="lpi_answer" /><attribute name="lpi_application" /><attribute name="lpi_question" /><attribute name="lpi_userresponseid" /><attribute name="lpi_questiondatatype" /><attribute name="lpi_rownumber"/><attribute name="lpi_columnname"/><filter><condition attribute="lpi_application" operator="eq" value="${applicationId}" /></filter></entity></fetch>`;

      const url = `/_api/lpi_userresponses?fetchXml=${encodeURIComponent(
        CleanFetchForWebAPI(fetchXml)
      )}`;
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      const data = await response.json();
      // Populate answersStore with existing answers
      for (const item of data.value) {
        const questionId = item["_lpi_question_value"];
        const answerValue = item["lpi_answer"];
        const answerId = item["lpi_userresponseid"];
        const dataType = item["lpi_questiondatatype"];
        const row = item["lpi_rownumber"];
        const column = item["lpi_columnname"];
        const key =
          dataType === "Table" ? `${questionId}_${row}_${column}` : questionId;
        let storeData = {
          questionId,
          answerId,
          answerValue,
          originalValue: answerValue,
          dataType,
          rowNumber: row,
          columnName: column,
        };

        // For File type, fetch from annotations
        if (dataType === "File" && answerId) {
          console.log(`Loading file for question ${questionId}, response ${answerId}`);
          const annotations = await fetchAnnotationsForUserResponse(answerId);

          if (annotations.length > 0) {
            const annotation = annotations[0];
            storeData.fileData = {
              fileName: annotation.filename,
              fileSize: 0,
              fileType: annotation.mimetype,
              base64Content: annotation.documentbody,
            };
            // Store annotation ID for later updates
            fileAnnotationsMap.set(questionId, annotation.annotationid);
            console.log(`Loaded file from annotation: ${annotation.filename}`);
          }
        }

        answersStore.set(key, storeData);
      }

      console.log("Loaded existing answers:", answersStore.size);
    } catch (error) {
      console.error("Error loading existing application:", error);
      alert("Failed to load application data. Please try again.");
      window.location.href = "/";
    } finally {
      setLoading(false);
    }
  }
  function restoreAnswers() {
    // Questions currently rendered
    const visibleQuestions = new Set(
      Array.from(container.querySelectorAll("[data-question-block-id]")).map(
        (el) => el.dataset.questionBlockId
      )
    );
    answersStore.forEach((answer) => {
      const { questionId, dataType, answerValue, rowNumber, columnName } =
        answer;
      // Skip answers not in current section
      if (!visibleQuestions.has(String(questionId))) {
        return;
      }
      if (dataType === "Table") {
        if (rowNumber == null || !columnName) {
          return;
        }
        ensureTableRowCount(questionId, Number(rowNumber) + 1);
        const input = container.querySelector(
          `[data-questionid="${questionId}"][data-rowindex="${rowNumber}"][data-columnkey="${columnName}"]`
        );
        if (input) {
          input.value = answerValue || "";
        }
        return;
      }
      if (answerValue === null || answerValue === "") {
        return;
      }
      const input = container.querySelector(
        `[data-questionid="${questionId}"]`
      );
      const groupInputs = container.querySelectorAll(
        `[data-group="${questionId}"]`
      );
      if (input && input.type !== "file") {
        input.value = answerValue;
      } else if (groupInputs.length) {
        if (groupInputs[0].type === "checkbox") {
          const values = answerValue.split(",");
          groupInputs.forEach((cb) => (cb.checked = values.includes(cb.value)));
        } else {
          groupInputs.forEach((r) => (r.checked = r.value === answerValue));
        }
      }
    });
  }
  // Character count validation for Text/TextArea
  function validateCharacterCount(value, minChars, maxChars, meta) {
    const charCount = (value || "").length;

    if (!minChars && !maxChars) {
      return { isValid: true, message: "" };
    }

    const minVal = minChars ? parseInt(minChars) : 0;
    const maxVal = maxChars ? parseInt(maxChars) : Infinity;

    if (minVal > 0 && charCount < minVal) {
      return {
        isValid: false,
        message: `❌ Minimum ${minChars} characters required (current: ${charCount})`,
      };
    }

    if (maxVal > 0 && charCount > maxVal) {
      return {
        isValid: false,
        message: `❌ Maximum ${maxChars} characters allowed (current: ${charCount})`,
      };
    }

    return { isValid: true, message: "" };
  }

  // Number range validation for Number/Decimal fields
  function validateNumberRange(value, minNumber, maxNumber, meta) {
    const numValue = parseFloat(value);

    if (isNaN(numValue)) {
      return { isValid: false, message: "❌ Please enter a valid number" };
    }

    if (!minNumber && !maxNumber) {
      return { isValid: true, message: "" };
    }

    const minVal = minNumber ? parseFloat(minNumber) : -Infinity;
    const maxVal = maxNumber ? parseFloat(maxNumber) : Infinity;

    if (minVal > -Infinity && numValue < minVal) {
      return {
        isValid: false,
        message: `❌ Minimum value ${minVal} required (current: ${numValue})`,
      };
    }

    if (maxVal < Infinity && numValue > maxVal) {
      return {
        isValid: false,
        message: `❌ Maximum value ${maxVal} allowed (current: ${numValue})`,
      };
    }

    return { isValid: true, message: "" };
  }

  // check for mandatory fields input
  function validateCurrentStep() {
    let isValid = true;
    const questionBlocks = container.querySelectorAll(".question-block");

    questionBlocks.forEach((block) => {
      const questionId = block.dataset.questionBlockId;
      const meta = questionsMetaStore.get(questionId) || {};
      const isRequired = block.dataset.required === "true";
      const errorEl = block.querySelector(`[data-error-for="${questionId}"]`);
      const singleInput = block.querySelector("[data-questionid]");
      const groupInputs = block.querySelectorAll("[data-group]");

      // Clear previous error
      if (errorEl) {
        errorEl.textContent = "";
        errorEl.classList.add("d-none");
      }

      // ===== STEP 1: CHECK IF REQUIRED =====
      if (isRequired) {
        let hasValue = false;

        if (singleInput) {
          hasValue = singleInput.value && singleInput.value.trim() !== "";
        } else if (groupInputs.length > 0) {
          hasValue = Array.from(groupInputs).some((input) => input.checked);
        }

        // Required field is EMPTY
        if (!hasValue) {
          isValid = false;
          if (errorEl) {
            errorEl.textContent =
              meta.hasError && meta.errorMessage
                ? meta.errorMessage
                : "This field is required.";
            errorEl.classList.remove("d-none");
            errorEl.classList.add("text-danger"); // RED
          }
          return;
        }

        // ===== STEP 2: CHARACTER LIMITS for required text fields =====
        if (meta.dataType === "Text" || meta.dataType === "TextArea") {
          if (singleInput) {
            const charValidation = validateCharacterCount(
              singleInput.value,
              meta.minCharacters,
              meta.maxCharacters,
              meta
            );
            if (!charValidation.isValid) {
              isValid = false;
              if (errorEl) {
                errorEl.textContent = charValidation.message;
                errorEl.classList.remove("d-none");
                errorEl.classList.add("text-danger"); // RED
              }
            }
          }
        }

        // ===== STEP 3: NUMBER RANGE for required number fields =====
        if (meta.dataType === "Number" || meta.dataType === "Decimal") {
          if (singleInput) {
            const numberValidation = validateNumberRange(
              singleInput.value,
              meta.minNumber,
              meta.maxNumber,
              meta
            );
            if (!numberValidation.isValid) {
              isValid = false;
              if (errorEl) {
                errorEl.textContent = numberValidation.message;
                errorEl.classList.remove("d-none");
                errorEl.classList.add("text-danger"); // RED
              }
            }
          }
        }
      } else {
        // ===== NON-REQUIRED FIELD =====
        // For text fields: Only validate if user entered at least 1 character
        if (meta.dataType === "Text" || meta.dataType === "TextArea") {
          if (singleInput && singleInput.value.trim().length > 0) {
            const charValidation = validateCharacterCount(
              singleInput.value,
              meta.minCharacters,
              meta.maxCharacters,
              meta
            );
            if (!charValidation.isValid) {
              isValid = false;
              if (errorEl) {
                errorEl.textContent = charValidation.message;
                errorEl.classList.remove("d-none");
                errorEl.classList.add("text-danger"); // RED
              }
            }
          }
          // If 0 characters, NO ERROR - field passes
        }

        // For number fields: Only validate if user entered a value
        if (meta.dataType === "Number" || meta.dataType === "Decimal") {
          if (singleInput && singleInput.value.trim().length > 0) {
            const numberValidation = validateNumberRange(
              singleInput.value,
              meta.minNumber,
              meta.maxNumber,
              meta
            );
            if (!numberValidation.isValid) {
              isValid = false;
              if (errorEl) {
                errorEl.textContent = numberValidation.message;
                errorEl.classList.remove("d-none");
                errorEl.classList.add("text-danger"); // RED
              }
            }
          }
          // If empty, NO ERROR - field passes
        }
      }
    });

    return isValid;
  }
  // nextBtn functionality
  nextBtn.addEventListener("click", async function () {
    if (currentStepIndex < steps.length - 1) {
      await goToStep(currentStepIndex + 1);
    }
  });
  // backBtn functionality
  backBtn.addEventListener("click", async function () {
    collectAnswers();
    if (currentStepIndex > 0) {
      currentStepIndex--;
      await activateStep(steps[currentStepIndex]);
    }
  });

  // Submit Button Functionality
  submitBtn.addEventListener("click", async function () {
    try {
      if (!validateCurrentStep()) return;
      setLoading(true);
      await collectAnswers();

      if (submissionId == null && !isEditMode) {
        result = await createApplication();
        submissionId = result;
      }

      await buildAnsPayload();
      const token = await getRequestVerificationToken();

      // Get current date and time in ISO format
      const submissionDate = new Date().toISOString();

      const updateApplicationStatus = {
        statuscode: 855890001,
        lpi_submissiondate: submissionDate,
      };

      await fetch(`/_api/lpi_applications(${submissionId})`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          __RequestVerificationToken: token,
        },
        body: JSON.stringify(updateApplicationStatus),
      });

      // Fetch the application details to get lpi_name
      const applicationDetails = await fetch(`/_api/lpi_applications(${submissionId})`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      }).then(response => response.json());

      const applicationNumber = applicationDetails.lpi_name;

      // Show success page with animation
      showSuccessPage(applicationNumber);

    } catch (error) {
      console.error("Error submitting application:", error);
      alert("Failed to submit application. Please try again.");
    } finally {
      setLoading(false);
    }
  });

  // Success page with animations
  function showSuccessPage(applicationNumber) {
    const successPageHTML = `
    <div id="successPageContainer" style="
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 9999;
      margin: 0;
      padding: 0;
    ">
      <div style="
        text-align: center;
        color: white;
        display: flex;
        flex-direction: column;
        height: 100%;
        justify-content: center;
        padding: 20px;
      ">
        <!-- Animated Checkmark -->
        <div id="checkmarkContainer" style="
          display: flex;
          justify-content: center;
          align-items: center;
          margin-bottom: 30px;
        ">
          <svg id="checkmarkSVG" viewBox="0 0 52 52" style="width: 80px; height: 80px;">
            <circle id="checkCircle" cx="26" cy="26" r="25" fill="none" stroke="white" stroke-width="2" style="opacity: 0; transform-origin: 26px 26px; transform: scale(0);"/>
            <path id="checkPath" d="M14.1 27.2l7.1 7.2 16.7-16.8" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="stroke-dasharray: 48; stroke-dashoffset: 48;"/>
          </svg>
        </div>

        <!-- Success Text -->
        <h1 id="successTitle" style="
          font-size: 32px;
          font-weight: bold;
          margin: 20px 0;
          opacity: 0;
          transform: translateY(20px);
        ">Your Application is Submitted!</h1>

        <!-- Application Number -->
        <div id="applicationInfo" style="
          background: rgba(255, 255, 255, 0.2);
          padding: 20px 30px;
          border-radius: 10px;
          margin: 20px auto;
          max-width: 400px;
          opacity: 0;
          transform: translateY(20px);
          backdrop-filter: blur(10px);
        ">
          <p style="margin: 0; font-size: 14px; opacity: 0.9;">Application Number</p>
          <p id="appNumber" style="
            margin: 10px 0 0 0;
            font-size: 28px;
            font-weight: bold;
            letter-spacing: 1px;
          ">${applicationNumber}</p>
        </div>

        <!-- Subtitle -->
        <p id="successSubtitle" style="
          font-size: 16px;
          margin-top: 20px;
          opacity: 0;
          transform: translateY(20px);
          max-width: 500px;
          margin-left: auto;
          margin-right: auto;
        ">Please save this number for your reference</p>

        <!-- Redirecting text -->
        <p id="redirectText" style="
          font-size: 14px;
          margin-top: 40px;
          opacity: 0;
        ">Redirecting to Application List in <span id="countdown">5</span>s...</p>

         <!-- Button Container -->
        <div style="
          display: flex;
          gap: 15px;
          justify-content: center;
          margin-top: 30px;
          flex-wrap: wrap;
        ">
          <!-- View Applications Button -->
          <button id="viewApplicationsBtn" style="
            background-color: white;
            color: #667eea;
            border: none;
            padding: 12px 40px;
            border-radius: 25px;
            cursor: pointer;
            font-size: 16px;
            font-weight: bold;
            opacity: 0;
            transform: translateY(20px);
            transition: all 0.3s ease;
            box-shadow: 0 4px 15px rgba(0, 0, 0, 0.2);
          ">View Applications</button>

          <!-- Print Application Button -->
          <button id="printApplicationBtn" style="
            background-color: rgba(255, 255, 255, 0.15);
            color: white;
            border: 2px solid white;
            padding: 12px 40px;
            border-radius: 25px;
            cursor: pointer;
            font-size: 16px;
            font-weight: bold;
            opacity: 0;
            transform: translateY(20px);
            transition: all 0.3s ease;
          ">Print Application</button>

          <!-- Back to Home Button -->
          <button id="backToHomeBtn" style="
            background-color: transparent;
            color: white;
            border: 2px solid white;
            padding: 12px 40px;
            border-radius: 25px;
            cursor: pointer;
            font-size: 16px;
            font-weight: bold;
            opacity: 0;
            transform: translateY(20px);
            transition: all 0.3s ease;
          ">Back to Home</button>
        </div>
    <style>
      @keyframes slideInCircle {
        0% {
          opacity: 0;
          transform: scale(0);
        }
        100% {
          opacity: 1;
          transform: scale(1);
        }
      }

      @keyframes drawCheckmark {
        0% {
          stroke-dashoffset: 48;
        }
        100% {
          stroke-dashoffset: 0;
        }
      }

      @keyframes slideInText {
        0% {
          opacity: 0;
          transform: translateY(20px);
        }
        100% {
          opacity: 1;
          transform: translateY(0);
        }
      }

      @keyframes fadeIn {
        0% {
          opacity: 0;
        }
        100% {
          opacity: 1;
        }
      }

      #checkCircle {
        animation: slideInCircle 0.6s ease-out 0.3s forwards;
      }

      #checkPath {
        animation: drawCheckmark 0.6s ease-out 0.8s forwards;
      }

      #successTitle {
        animation: slideInText 0.6s ease-out 0.4s forwards;
      }

      #applicationInfo {
        animation: slideInText 0.6s ease-out 0.6s forwards;
      }

      #successSubtitle {
        animation: slideInText 0.6s ease-out 0.8s forwards;
      }

      #redirectText {
        animation: fadeIn 0.6s ease-out 1.2s forwards;
      }

      #viewApplicationsBtn {
        animation: slideInText 0.6s ease-out 1s forwards !important;
      }

      #backToHomeBtn {
        animation: slideInText 0.6s ease-out 1.1s forwards !important;
      }
 #printApplicationBtn {
        animation: slideInText 0.6s ease-out 1.05s forwards !important;
      }

      #printApplicationBtn:hover {
        background-color: rgba(255, 255, 255, 0.2);
        transform: scale(1.05);
      }

      #printApplicationBtn:active {
        transform: scale(0.98);
      }
      #viewApplicationsBtn:hover {
        transform: scale(1.05);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
      }

      #viewApplicationsBtn:active {
        transform: scale(0.98);
      }

      #backToHomeBtn:hover {
        background-color: rgba(255, 255, 255, 0.2);
        transform: scale(1.05);
      }

      #backToHomeBtn:active {
        transform: scale(0.98);
      }
    </style>
  `;

    document.body.insertAdjacentHTML('beforeend', successPageHTML);

    const redirectToView = () => {
      const container = document.getElementById('successPageContainer');
      if (container) {
        container.remove();
      }
      window.location.href = `/Application`;
    };

    const redirectToHome = () => {
      const container = document.getElementById('successPageContainer');
      if (container) {
        container.remove();
      }
      window.location.href = `/`;
    };

    // Auto redirect after 15 seconds
    let countdown = 15;
    const countdownInterval = setInterval(() => {
      countdown--;
      const countdownElement = document.getElementById('countdown');
      if (countdownElement) {
        countdownElement.textContent = countdown;
      }

      if (countdown <= 0) {
        clearInterval(countdownInterval);
        redirectToView();
      }
    }, 1000);

    // View Applications Button click handler
    document.getElementById('viewApplicationsBtn').addEventListener('click', function () {
      clearInterval(countdownInterval);
      redirectToView();
    });

    document.getElementById("printApplicationBtn").addEventListener("click", async function () {
      try {
       await printSubmittedApplication(applicationNumber);
      } catch (error) {
        console.error("Print failed:", error);
        alert("Unable to generate print view.");
      }
    });

    document.getElementById("backToHomeBtn").addEventListener("click", function () {
      clearInterval(countdownInterval);
      redirectToHome();
    });
  }
  document.getElementById("printFormApplicationBtn").addEventListener("click", async function () {
    try {
      await printSubmittedApplication(applicationNumber);
    } catch (error) {
      console.error("Print failed:", error);
      alert("Unable to generate print view.");
    }
  });

  //Print Functionality Start
  async function printSubmittedApplication(applicationNumber) {
    const sections = await getAllSectionsForPrint();
    const printableHtml = buildPrintableHtml(sections, applicationNumber);
    openPrintWindow(printableHtml);
  }

  async function getAllSectionsForPrint() {
    const allSections = [];

    for (const step of steps) {
      const currentSectionId = step.dataset.section;
      const currentSectionTitle = step.dataset.title || "";
      const key = cacheKey(currentSectionId);

      let questions = questionsCache.get(key);

      if (!questions) {
        const result = await fetch(
          `get-portal-data?flowId=${flowId}&sectionId=${currentSectionId}`
        );
        const response = await result.text();
        const data = JSON.parse(response.trim());
        questions = data.value || [];
        questionsCache.set(key, questions);
      }

      allSections.push({
        sectionId: currentSectionId,
        sectionTitle: currentSectionTitle,
        questions,
      });
    }

    return allSections;
  }

  function buildPrintableHtml(allSections, applicationNumber) {
    const sectionsHtml = allSections
      .map((section) => {
        const grouped = {};

        section.questions.forEach((item) => {
          const subsection = item["HSS.lpi_subsectiontitle"] || "General";
          if (!grouped[subsection]) {
            grouped[subsection] = [];
          }
          grouped[subsection].push(item);
        });

        const subsectionHtml = Object.keys(grouped)
          .map((subsection) => {
            const questionsHtml = grouped[subsection]
              .map((item) => {
                const questionBody = item["QF.lpi_questionbody"] || "";
                 const dataType = item["QF.lpi_answerdatatype"];
                  if (dataType === "HTML") {
        return `
          <div class="print-html-block">
            ${sanitizeTrustedHtml(questionBody)}
          </div>
        `;
      }
                const answerHtml = formatAnswerForPrint(item);
                return `
                  <div class="print-question">
                    <div class="print-question-title">${escapeHtml(questionBody)}</div>
                    <div class="print-answer">${answerHtml}</div>
                  </div>
                `;
              })
              .join("");

            return `
              <div class="print-subsection">
                <h3>${escapeHtml(subsection)}</h3>
                ${questionsHtml}
              </div>
            `;
          })
          .join("");

        return `
          <section class="print-section">
            <h2>${escapeHtml(section.sectionTitle)}</h2>
            ${subsectionHtml}
          </section>
        `;
      })
      .join("");

    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Application Print View</title>
          <style>
            body {
              font-family: Arial, sans-serif;
              color: #222;
              margin: 24px;
              line-height: 1.4;
            }

            h1, h2, h3 {
              margin-bottom: 8px;
            }

            .print-meta {
              margin-bottom: 24px;
              padding-bottom: 12px;
              border-bottom: 2px solid #ccc;
            }

            .print-section {
              margin-bottom: 28px;
              page-break-inside: avoid;
            }

            .print-subsection {
              margin-bottom: 20px;
            }

            .print-question {
              margin-bottom: 14px;
              padding-bottom: 10px;
              border-bottom: 1px solid #e2e2e2;
            }

            .print-question-title {
              font-weight: bold;
              margin-bottom: 4px;
            }

            .print-answer {
              white-space: pre-wrap;
            }

            .print-table {
              width: 100%;
              border-collapse: collapse;
              margin-top: 8px;
            }

            .print-table th,
            .print-table td {
              border: 1px solid #bbb;
              padding: 6px 8px;
              text-align: left;
              vertical-align: top;
            }

            .print-table th {
              background: #f5f5f5;
            }

            @media print {
              body {
                margin: 12mm;
              }
            }
          </style>
        </head>
        <body>
          <h1>${escapeHtml(applicationTitle)}</h1>
          <div class="print-meta">
            <div><strong>Application Number:</strong> ${escapeHtml(applicationNumber || "")}</div>
            <div><strong>Application ID:</strong> ${escapeHtml(submissionId || "")}</div>
            <div><strong>Printed On:</strong> ${escapeHtml(new Date().toLocaleString())}</div>
          </div>
          ${sectionsHtml}
        </body>
      </html>
    `;
  }

  function sanitizeTrustedHtml(html) {
    if (!html) return "";

    const template = document.createElement("template");
    template.innerHTML = html;

    template.content.querySelectorAll("script, iframe, object, embed").forEach((el) => el.remove());

    template.content.querySelectorAll("*").forEach((el) => {
      [...el.attributes].forEach((attr) => {
        const name = attr.name.toLowerCase();
        const value = attr.value || "";

        if (name.startsWith("on")) {
          el.removeAttribute(attr.name);
        }

        if ((name === "href" || name === "src") && value.trim().toLowerCase().startsWith("javascript:")) {
          el.removeAttribute(attr.name);
        }
      });
    });

    return template.innerHTML;
  }


  function formatAnswerForPrint(item) {
    const questionId = String(item["QF.lpi_questionframework1id"]);
    const dataType = item["QF.lpi_answerdatatype"];

    if (dataType === "Table") {
      return formatTableAnswerForPrint(questionId, item["QF.lpi_tableschema"]);
    }

    const answer = answersStore.get(questionId);

    if (!answer) {
      return "<em>No answer provided</em>";
    }

    if (dataType === "File") {
      return answer.fileData?.fileName
        ? `Attached file: ${escapeHtml(answer.fileData.fileName)}`
        : "<em>No file attached</em>";
    }

    return answer.answerValue
      ? escapeHtml(answer.answerValue)
      : "<em>No answer provided</em>";
  }

  function formatTableAnswerForPrint(questionId, tableConfig) {
    const rows = [];

    answersStore.forEach((value) => {
      if (
        String(value.questionId) === String(questionId) &&
        value.dataType === "Table" &&
        !value.isDeleted &&
        value.answerValue
      ) {
        rows.push(value);
      }
    });

    if (!rows.length) {
      return "<em>No answer provided</em>";
    }

    const configuredColumns = Array.isArray(tableConfig?.columns)
      ? tableConfig.columns.map((col) => ({
          key: String(col.key || ""),
          label: col.label || col.key || "",
        }))
      : [];

    const groupedRows = new Map();

    rows.forEach((row) => {
      const rowIndex = Number(row.rowNumber || 0);

      if (!groupedRows.has(rowIndex)) {
        groupedRows.set(rowIndex, {});
      }

      groupedRows.get(rowIndex)[String(row.columnName)] = row.answerValue || "";
    });

    const fallbackColumns = Array.from(
      new Set(rows.map((row) => String(row.columnName)))
    ).map((key) => ({ key, label: key }));

    const columns = configuredColumns.length ? configuredColumns : fallbackColumns;

    const headerHtml = columns
      .map((col) => `<th>${escapeHtml(col.label)}</th>`)
      .join("");

    const bodyHtml = Array.from(groupedRows.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, rowData]) => {
        const cellHtml = columns
          .map((col) => `<td>${escapeHtml(rowData[col.key] || "")}</td>`)
          .join("");

        return `<tr>${cellHtml}</tr>`;
      })
      .join("");

  return `
    <table class="print-table">
      <thead>
        <tr>${headerHtml}</tr>
      </thead>
      <tbody>
        ${bodyHtml}
      </tbody>
    </table>
  `;
  }

function openPrintWindow(html) {
  const printWindow = window.open("", "_blank", "width=1200,height=900");

  if (!printWindow) {
    alert("Pop-up blocked. Please allow pop-ups to print.");
    return;
  }

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();

  printWindow.onload = function () {
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 400);
  };
}
// Print Functionality Over
  async function goToStep(targetIndex) {
    try {
      if (targetIndex === currentStepIndex) return;
      if (!validateCurrentStep()) return;

      setLoading(true);

      let size = await collectAnswers();

      if (submissionId == null && size > 0 && !isEditMode) {
        result = await createApplication();
        submissionId = result;
      }

      if (!isReadOnly) {
        await buildAnsPayload();
      }

      currentStepIndex = targetIndex;
      await activateStep(steps[currentStepIndex]);
    } catch (error) {
      console.error("Error saving Answers:", error);
      alert("Failed to save data. Please try again.");
    }
  }

  // Popup function
  function showSuccessPopup(applicationNumber) {
    const popupHTML = `
    <div id="successPopupOverlay" style="
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background-color: rgba(0, 0, 0, 0.5);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 9999;
    ">
      <div style="
        background: white;
        padding: 30px;
        border-radius: 8px;
        text-align: center;
        box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
        max-width: 400px;
      ">
        <h2 style="margin: 0 0 15px 0; color: #333;">✓ Application Submitted</h2>
        <p style="margin: 15px 0; color: #666; font-size: 16px;">
          Your application has been successfully submitted.
        </p>
        <p style="margin: 15px 0; color: #333;">
          <strong>Application Number:</strong> <span style="color: #0066cc; font-weight: bold;">${applicationNumber}</span>
        </p>
        <p style="margin: 15px 0; color: #666; font-size: 14px;">
          Please save this number for your reference.
        </p>
        <button id="okButton" style="
          background-color: #0066cc;
          color: white;
          border: none;
          padding: 10px 30px;
          border-radius: 4px;
          cursor: pointer;
          font-size: 16px;
          margin-top: 15px;
        ">OK</button>
      </div>
    </div>
  `;

    document.body.insertAdjacentHTML('beforeend', popupHTML);

    document.getElementById('okButton').addEventListener('click', function () {
      document.getElementById('successPopupOverlay').remove();
      window.location.href = `/Application`;
    });
  }

  function CleanFetchForWebAPI(fetchXml) {
    return fetchXml.replace(/\r?\n|\r/g, "").replace(/>\s+</g, "><");
  }
  function ensureFilePreviewModal() {
    if (document.getElementById("filePreviewModal")) return;
    document.body.insertAdjacentHTML(
      "beforeend",
      `
    <div class="modal fade" id="filePreviewModal" tabindex="-1" aria-hidden="true">
      <div class="modal-dialog modal-xl modal-dialog-centered">
        <div class="modal-content">
          <div class="modal-header d-flex justify-content-between align-items-center">
            <h5 class="modal-title mb-0">File Preview</h5>
            <button
              type="button"
              class="btn btn-sm btn-outline-secondary"
              data-bs-dismiss="modal"
              aria-label="Close">
              &times;
            </button>
          </div>
          <div class="modal-body">
            <div id="filePreviewModalContent"></div>
          </div>
        </div>
      </div>
    </div>
  `
    );
  }
  function escapeHtml(text) {
    if (!text) return "";
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    };
    return text.replace(/[&<>"']/g, (m) => map[m]);
  }
  function openFilePreviewModal(file) {
    ensureFilePreviewModal();
    const modalEl = document.getElementById("filePreviewModal");
    const contentEl = document.getElementById("filePreviewModalContent");
    const titleEl = modalEl.querySelector(".modal-title");
    const objectUrl = URL.createObjectURL(file);
    titleEl.textContent = file.name;
    contentEl.innerHTML = "";
    if (file.type.startsWith("image/")) {
      contentEl.innerHTML = `<img src="${objectUrl}" alt="${escapeHtml(
        file.name
      )}" class="img-fluid rounded" />`;
    } else if (file.type === "application/pdf") {
      contentEl.innerHTML = `<iframe src="${objectUrl}" style="width:100%;height:75vh;border:0;"></iframe>`;
    } else if (
      file.type.startsWith("text/") ||
      file.name.toLowerCase().endsWith(".txt")
    ) {
      file.text().then((text) => {
        contentEl.innerHTML = `<pre style="white-space:pre-wrap;max-height:75vh;overflow:auto;">${escapeHtml(
          text
        )}</pre>`;
      });
    } else {
      contentEl.innerHTML = `
      <div class="alert alert-secondary mb-0">
        Preview not available for this file type.<br>
        <strong>${escapeHtml(file.name)}</strong>
      </div>`;
    }
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }

  function previewExistingFile(fileData) {
    ensureFilePreviewModal();
    const modalEl = document.getElementById("filePreviewModal");
    const contentEl = document.getElementById("filePreviewModalContent");
    const titleEl = modalEl.querySelector(".modal-title");

    titleEl.textContent = fileData.fileName;
    contentEl.innerHTML = "";

    const base64Data = fileData.base64Content;
    const mimeType = fileData.fileType || "application/octet-stream";
    const dataUrl = `data:${mimeType};base64,${base64Data}`;

    if (mimeType.startsWith("image/")) {
      contentEl.innerHTML = `<img src="${dataUrl}" alt="${escapeHtml(
        fileData.fileName
      )}" class="img-fluid rounded" />`;
    } else if (mimeType === "application/pdf") {
      contentEl.innerHTML = `<iframe src="${dataUrl}" style="width:100%;height:75vh;border:0;"></iframe>`;
    } else if (mimeType.startsWith("text/")) {
      try {
        const binaryString = atob(base64Data);
        const text = decodeURIComponent(escape(binaryString));
        contentEl.innerHTML = `<pre style="white-space:pre-wrap;max-height:75vh;overflow:auto;">${escapeHtml(
          text
        )}</pre>`;
      } catch (e) {
        contentEl.innerHTML = `<div class="alert alert-secondary mb-0">Unable to preview text file.</div>`;
      }
    } else {
      contentEl.innerHTML = `
      <div class="alert alert-secondary mb-0">
        Preview not available for this file type.<br>
        <strong>${escapeHtml(fileData.fileName)}</strong>
      </div>`;
    }

    bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }
  function bindFilePreviewWithAttachmentSupport(questionId, scope = document) {
    const input = scope.querySelector(
      `input[type="file"][data-questionid="${questionId}"]`
    );
    const textEl = scope.querySelector(`#file-preview-text-${questionId}`);
    const previewBtn = scope.querySelector(`#file-preview-btn-${questionId}`);
    const deleteBtn = scope.querySelector(`#file-delete-btn-${questionId}`);
    if (!input || !textEl || !previewBtn || !deleteBtn) return;

    let existingFileData = null;

    const answerData = answersStore.get(questionId);
    if (answerData && answerData.fileData) {
      existingFileData = answerData.fileData;
      textEl.textContent = `Current: ${existingFileData.fileName}`;
      previewBtn.classList.remove("d-none");
      if (!isReadOnly) {
        deleteBtn.classList.remove("d-none");
      }
    }

    input.addEventListener("change", function () {
      const currentFile = this.files?.[0] || null;
      if (!currentFile) {
        return;
      }
      textEl.textContent = `New: ${currentFile.name} (${Math.round(
        currentFile.size / 1024
      )} KB)`;
      previewBtn.classList.remove("d-none");
      deleteBtn.classList.remove("d-none");
      openFilePreviewModal(currentFile);
    });

    previewBtn.addEventListener("click", function () {
      const currentFile = input.files?.[0] || null;
      if (currentFile) {
        openFilePreviewModal(currentFile);
      } else if (existingFileData) {
        previewExistingFile(existingFileData);
      }
    });
  }

  // Update buildAnsPayload() function
  async function buildAnsPayload() {
    if (!submissionId) return;
    try {
      const token = await getRequestVerificationToken();
      const createPromises = [];
      const updatePromises = [];
      const deletePromises = [];

      // FIRST: Handle deleted file annotations
      for (const [questionId, annotationIdOrStatus] of fileAnnotationsMap.entries()) {
        if (annotationIdOrStatus === "DELETE") {
          deletePromises.push(
            (async () => {
              try {
                // Find the actual annotation ID from the answer store
                const answerData = answersStore.get(questionId);
                if (answerData && answerData.answerId) {
                  const annotations = await fetchAnnotationsForUserResponse(answerData.answerId);
                  if (annotations && annotations.length > 0) {
                    for (const annotation of annotations) {
                      await deleteFileAnnotation(annotation.annotationid);
                    }
                  }
                }
                fileAnnotationsMap.delete(questionId);
              } catch (error) {
                console.error(`Error deleting annotation for question ${questionId}:`, error);
              }
            })()
          );
        }
      }

      // Wait for all deletions to complete before processing other operations
      await Promise.all(deletePromises);

      answersStore.forEach((ans) => {
        const {
          questionId,
          answerId,
          answerValue,
          originalValue,
          dataType,
          rowNumber = null,
          columnName = null,
          fileData = null,
          isNewFile = false,
          isDeleted
        } = ans;
        if (ans.isDeleted && ans.answerId) {
          updatePromises.push(
            fetch(`/_api/lpi_userresponses(${ans.answerId})`, {
              method: "DELETE",
              headers: {
                __RequestVerificationToken: token,
                "If-Match": "*"
              }
            }).then(() => {
              const key =
                ans.dataType === "Table"
                  ? `${ans.questionId}_${ans.rowNumber}_${ans.columnName}`
                  : ans.questionId;
              answersStore.delete(key);
            })
          );
          return;
        }
        if (!answerId) {
          let createPayload = {
            "lpi_Application@odata.bind": `/lpi_applications(${submissionId})`,
            "lpi_Question@odata.bind": `/lpi_questionframework1s(${questionId})`,
            "lpi_Contact@odata.bind": `/contacts(${contactId})`,
            lpi_questiondatatype: dataType,
            lpi_answer: answerValue || "",
          };

          if (dataType === "Table" && rowNumber !== null && columnName) {
            createPayload.lpi_rownumber = rowNumber;
            createPayload.lpi_columnname = columnName;
          }
          createPromises.push(
            fetch("/_api/lpi_userresponses", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                __RequestVerificationToken: token,
              },
              body: JSON.stringify(createPayload),
            }).then(async (res) => {
              if (!res.ok) {
                throw new Error(await res.text());
              }
              const id = res.headers.get("entityid");
              const storeKey =
                dataType === "Table"
                  ? `${questionId}_${rowNumber}_${columnName}`
                  : questionId;
              answersStore.set(storeKey, {
                ...ans,
                answerId: id,
                originalValue: answerValue,
              });

              // If file, create annotation
              if (dataType === "File" && fileData) {
                const annotationId = await createFileAnnotation(id, questionId, fileData);
                if (annotationId) {
                  fileAnnotationsMap.set(questionId, annotationId);
                }
              }
            })
          );
        } else if (dataType === "File" && isNewFile && fileData) {
          // File replacement scenario
          updatePromises.push(
            (async () => {
              try {
                const updatePayload = {
                  lpi_answer: answerValue || "",
                };

                const res = await fetch(`/_api/lpi_userresponses(${answerId})`, {
                  method: "PATCH",
                  headers: {
                    "Content-Type": "application/json",
                    __RequestVerificationToken: token,
                  },
                  body: JSON.stringify(updatePayload),
                });

                if (!res.ok) {
                  throw new Error(await res.text());
                }

                console.log(`Updated user response ${answerId} for question ${questionId}`);

                const currentAnnotations = await fetchAnnotationsForUserResponse(answerId);

                if (currentAnnotations && currentAnnotations.length > 0) {
                  for (const annotation of currentAnnotations) {
                    console.log(`Deleting old annotation ${annotation.annotationid}`);
                    const deleteSuccess = await deleteFileAnnotation(annotation.annotationid);
                    if (deleteSuccess) {
                      console.log(`Old annotation ${annotation.annotationid} deleted successfully`);
                    }
                  }
                }

                const newAnnotationId = await createFileAnnotation(answerId, questionId, fileData);
                if (newAnnotationId) {
                  fileAnnotationsMap.set(questionId, newAnnotationId);
                  console.log(`New annotation ${newAnnotationId} created for question ${questionId}`);
                }

                answersStore.set(questionId, {
                  ...ans,
                  answerId: answerId,
                  originalValue: answerValue,
                  isNewFile: false,
                });
              } catch (error) {
                console.error(`Error during file replacement for question ${questionId}:`, error);
                throw error;
              }
            })()
          );
        } else if (dataType === "File" && !fileData && answerId && originalValue) {
          // File was deleted - need to clear the answer and delete annotation
          updatePromises.push(
            (async () => {
              try {
                const updatePayload = {
                  lpi_answer: "",
                };

                const res = await fetch(`/_api/lpi_userresponses(${answerId})`, {
                  method: "PATCH",
                  headers: {
                    "Content-Type": "application/json",
                    __RequestVerificationToken: token,
                  },
                  body: JSON.stringify(updatePayload),
                });

                if (!res.ok) {
                  throw new Error(await res.text());
                }

                // Delete associated annotations
                const currentAnnotations = await fetchAnnotationsForUserResponse(answerId);
                if (currentAnnotations && currentAnnotations.length > 0) {
                  for (const annotation of currentAnnotations) {
                    await deleteFileAnnotation(annotation.annotationid);
                  }
                }

                answersStore.set(questionId, {
                  ...ans,
                  answerId: answerId,
                  originalValue: "",
                  isNewFile: false,
                  fileData: null,
                });
              } catch (error) {
                console.error(`Error deleting file for question ${questionId}:`, error);
                throw error;
              }
            })()
          );
        } else if (answerValue !== originalValue) {
          const updatePayload = {
            lpi_answer: answerValue || "",
          };

          if (dataType === "Table" && rowNumber !== null && columnName) {
            updatePayload.lpi_rownumber = rowNumber;
            updatePayload.lpi_columnname = columnName;
          }
          updatePromises.push(
            fetch(`/_api/lpi_userresponses(${answerId})`, {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                __RequestVerificationToken: token,
              },
              body: JSON.stringify(updatePayload),
            }).then(async () => {
              const storeKey =
                dataType === "Table"
                  ? `${questionId}_${rowNumber}_${columnName}`
                  : questionId;
              answersStore.set(storeKey, {
                ...ans,
                answerId: answerId,
                originalValue: answerValue,
                isNewFile: false,
              });
            })
          );
        }
      });

      await Promise.all([...createPromises, ...updatePromises]);
      console.log("Answers and files saved successfully");
    } catch (error) {
      console.error("Error saving answers:", error);
      throw error;
    }
  }

  function getRequestVerificationToken() {
    return new Promise((resolve, reject) => {
      shell.getTokenDeferred().done(resolve).fail(reject);
    });
  }

  function ensureTableRowCount(questionId, targetRowCount) {
    const block = container.querySelector(
      `[data-question-block-id="${questionId}"]`
    );
    if (!block) return;
    const addBtn = block.querySelector("button.add-row");
    if (!addBtn) return;
    let currentRowCount = block.querySelectorAll(
      `[data-questionid="${questionId}"][data-datatype="Table"][data-rowindex]`
    ).length;
    const uniqueRows = new Set(
      Array.from(
        block.querySelectorAll(
          `[data-questionid="${questionId}"][data-datatype="Table"][data-rowindex]`
        )
      ).map((el) => el.dataset.rowindex)
    );
    currentRowCount = uniqueRows.size;
    while (currentRowCount < targetRowCount) {
      addBtn.click();
      currentRowCount++;
    }
  }
});
