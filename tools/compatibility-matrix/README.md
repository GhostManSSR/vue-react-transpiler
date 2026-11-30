# React ↔ Vue compatibility matrix

Локальное Streamlit-приложение с фильтруемой тепловой матрицей поддерживаемых,
частично поддерживаемых и неподдерживаемых механизмов текущего конвертера.
Данные матрицы курируются по реализации и тестам проекта; приложение не анализирует
исходный код автоматически.

## Запуск в WSL

Из корня репозитория:

```bash
cd tools/compatibility-matrix
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
streamlit run app.py
```

Streamlit напечатает локальный URL, обычно `http://localhost:8501`. Остановить
сервер можно сочетанием `Ctrl+C` в терминале WSL.
