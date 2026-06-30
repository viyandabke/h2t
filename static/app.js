document.addEventListener('DOMContentLoaded', () => {
    // DOM Elements
    const uploadSection = document.getElementById('uploadSection');
    const loadingSection = document.getElementById('loadingSection');
    const resultsSection = document.getElementById('resultsSection');
    
    const dragArea = document.getElementById('dragArea');
    const fileInput = document.getElementById('fileInput');
    const selectBtn = document.getElementById('selectBtn');
    
    const imgPreview = document.getElementById('imgPreview');
    const markdownPreview = document.getElementById('markdownPreview');
    const rawTextarea = document.getElementById('rawTextarea');
    
    const tabPreviewBtn = document.getElementById('tabPreviewBtn');
    const tabRawBtn = document.getElementById('tabRawBtn');
    const previewPane = document.getElementById('previewPane');
    const rawPane = document.getElementById('rawPane');
    
    const btnCopy = document.getElementById('btnCopy');
    const btnDownloadMd = document.getElementById('btnDownloadMd');
    const btnDownloadDocx = document.getElementById('btnDownloadDocx');
    const btnUploadNew = document.getElementById('btnUploadNew');
    
    const tokenBadge = document.getElementById('tokenBadge');
    const cacheBadge = document.getElementById('cacheBadge');
    
    const step1 = document.getElementById('step-1');
    const step2 = document.getElementById('step-2');
    const step3 = document.getElementById('step-3');
    
    let currentHash = '';
    let currentContent = '';
    let stepTimers = [];

    // --- Drag & Drop Listeners ---
    ['dragenter', 'dragover'].forEach(eventName => {
        dragArea.addEventListener(eventName, (e) => {
            e.preventDefault();
            dragArea.classList.add('drag-over');
        }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
        dragArea.addEventListener(eventName, (e) => {
            e.preventDefault();
            dragArea.classList.remove('drag-over');
        }, false);
    });

    dragArea.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const files = dt.files;
        if (files.length > 0) {
            handleFile(files[0]);
        }
    });

    selectBtn.addEventListener('click', () => {
        fileInput.click();
    });

    fileInput.addEventListener('change', (e) => {
        if (fileInput.files.length > 0) {
            handleFile(fileInput.files[0]);
        }
    });

    // --- File Processing ---
    function handleFile(file) {
        // Validate it's an image
        if (!file.type.startsWith('image/')) {
            showToast('Please upload an image file (PNG, JPG, or JPEG).', 'error');
            return;
        }

        // Read image client-side immediately to avoid hitting outputs/ on server disk
        const reader = new FileReader();
        reader.onload = (e) => {
            imgPreview.src = e.target.result;
        };
        reader.readAsDataURL(file);

        // 1. Swap views: Upload -> Loading
        uploadSection.classList.add('hidden');
        loadingSection.classList.remove('hidden');
        
        // 2. Start progress simulation
        startLoadingProgress();

        // 3. Prepare upload
        const formData = new FormData();
        formData.append('image', file);

        // 4. Send AJAX request
        fetch('/api/upload', {
            method: 'POST',
            body: formData
        })
        .then(response => {
            if (!response.ok) {
                return response.json().then(err => { throw new Error(err.error || 'Server error') });
            }
            return response.json();
        })
        .then(data => {
            completeLoadingProgress(() => {
                // Store state
                currentHash = data.hash;
                currentContent = data.content;
                
                // Set badge values
                tokenBadge.querySelector('span').textContent = data.tokens_used || 'N/A';
                if (data.cached) {
                    cacheBadge.classList.remove('hidden');
                } else {
                    cacheBadge.classList.add('hidden');
                }
                
                // Fill text area and preview
                rawTextarea.value = currentContent;
                renderMarkdown(currentContent);

                // Transition to results
                loadingSection.classList.add('hidden');
                resultsSection.classList.remove('hidden');
                showToast('Handwriting transcribed successfully!', 'success');
            });
        })
        .catch(error => {
            resetLoadingSteps();
            loadingSection.classList.add('hidden');
            uploadSection.classList.remove('hidden');
            showToast(error.message || 'An error occurred during transcription.', 'error');
        });
    }

    // --- Loading UI Animations ---
    function startLoadingProgress() {
        resetLoadingSteps();
        
        // Step 1 active immediately
        setStepState(step1, 'active');

        // Step 2 active after 1.5s
        stepTimers.push(setTimeout(() => {
            setStepState(step1, 'completed');
            setStepState(step2, 'active');
        }, 1500));

        // Step 3 active after 4s
        stepTimers.push(setTimeout(() => {
            setStepState(step2, 'completed');
            setStepState(step3, 'active');
        }, 4000));
    }

    function completeLoadingProgress(callback) {
        // Clear active timers
        stepTimers.forEach(t => clearTimeout(t));
        
        // Fast forward all steps to completed
        setStepState(step1, 'completed');
        setStepState(step2, 'completed');
        setStepState(step3, 'completed');
        
        // Small delay to let user see it's done before transition
        setTimeout(callback, 800);
    }

    function resetLoadingSteps() {
        stepTimers.forEach(t => clearTimeout(t));
        stepTimers = [];
        
        [step1, step2, step3].forEach(step => {
            step.className = 'step-item';
            const icon = step.querySelector('i');
            icon.className = 'fas fa-circle-notch fa-spin hidden';
        });
    }

    function setStepState(stepElement, state) {
        const icon = stepElement.querySelector('i');
        stepElement.className = 'step-item';
        
        if (state === 'active') {
            stepElement.classList.add('active');
            icon.className = 'fas fa-spinner fa-spin';
        } else if (state === 'completed') {
            stepElement.classList.add('completed');
            icon.className = 'fas fa-check-circle';
        }
    }

    // --- Markdown Rendering ---
    function renderMarkdown(text) {
        if (window.marked) {
            markdownPreview.innerHTML = marked.parse(text);
        } else {
            markdownPreview.textContent = text;
        }
    }

    // Sync live edits
    rawTextarea.addEventListener('input', (e) => {
        currentContent = e.target.value;
        renderMarkdown(currentContent);
    });

    // --- Tab Switching ---
    tabPreviewBtn.addEventListener('click', () => {
        tabPreviewBtn.classList.add('active');
        tabRawBtn.classList.remove('active');
        previewPane.classList.remove('hidden');
        rawPane.classList.add('hidden');
    });

    tabRawBtn.addEventListener('click', () => {
        tabRawBtn.classList.add('active');
        tabPreviewBtn.classList.remove('active');
        rawPane.classList.remove('hidden');
        previewPane.classList.add('hidden');
    });

    // --- Actions (Copy & Download) ---
    btnCopy.addEventListener('click', () => {
        navigator.clipboard.writeText(currentContent)
            .then(() => {
                showToast('Markdown copied to clipboard!', 'success');
            })
            .catch(() => {
                showToast('Failed to copy text.', 'error');
            });
    });

    btnDownloadMd.addEventListener('click', () => {
        // We can do this client-side
        const blob = new Blob([currentContent], { type: 'text/markdown;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', `study_notes_${currentHash.substring(0, 8)}.md`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        showToast('Markdown downloaded.', 'success');
    });

    btnDownloadDocx.addEventListener('click', () => {
        // Fetch the .docx directly as an in-memory stream from the backend using POST
        showToast('Preparing Word document...', 'success');
        
        fetch('/api/download/docx', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: currentContent })
        })
        .then(response => {
            if (!response.ok) throw new Error();
            return response.blob();
        })
        .then(blob => {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `study_notes_${currentHash.substring(0, 8) || 'export'}.docx`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            showToast('Word document downloaded.', 'success');
        })
        .catch(() => {
            showToast('Failed to generate DOCX file.', 'error');
        });
    });

    btnUploadNew.addEventListener('click', () => {
        // Reset inputs
        fileInput.value = '';
        currentHash = '';
        currentContent = '';
        
        // Transition back
        resultsSection.classList.add('hidden');
        uploadSection.classList.remove('hidden');
    });

    // --- Toast Alert Notification ---
    function showToast(message, type = 'success') {
        // Remove existing toast if any
        const existing = document.querySelector('.alert-toast');
        if (existing) existing.remove();

        const toast = document.createElement('div');
        toast.className = `alert-toast ${type}`;
        
        const iconClass = type === 'success' ? 'fa-check-circle' : 'fa-exclamation-circle';
        toast.innerHTML = `
            <i class="fas ${iconClass}"></i>
            <span>${message}</span>
        `;
        
        document.body.appendChild(toast);
        
        // Force reflow
        toast.offsetHeight;
        
        toast.classList.add('show');
        
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }
});
