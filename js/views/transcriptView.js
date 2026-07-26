import { stateStore } from '../models/stateStore.js';

export function renderTranscriptTable() {
    const tbody = document.getElementById('transcript-table-body');
    if (!tbody) return;

    const { transcriptData } = stateStore.getState();
    tbody.innerHTML = '';

    transcriptData.forEach((row, index) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><span class="timestamp-badge">${row.timestamp}</span></td>
            <td><textarea data-index="${index}" data-field="action">${row.action}</textarea></td>
            <td><textarea data-index="${index}" data-field="inputs">${row.inputs}</textarea></td>
            <td><textarea data-index="${index}" data-field="response">${row.response}</textarea></td>
        `;
        tbody.appendChild(tr);
    });

    tbody.querySelectorAll('textarea').forEach(textarea => {
        textarea.addEventListener('change', (e) => {
            const idx = parseInt(e.target.dataset.index, 10);
            const field = e.target.dataset.field;
            const value = e.target.value;
            
            const currentData = [...stateStore.getState().transcriptData];
            currentData[idx] = { ...currentData[idx], [field]: value };
            stateStore.setState({ transcriptData: currentData });
        });
    });
}
