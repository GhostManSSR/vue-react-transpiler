from __future__ import annotations

import html
from typing import Final

import streamlit as st


STATUS_LABELS: Final = {
    "supported": "Поддерживается",
    "partial": "Частично / предупреждение",
    "unsupported": "Не поддерживается",
}

STATUS_COLORS: Final = {
    "supported": "#238636",
    "partial": "#9a6700",
    "unsupported": "#cf222e",
}

FEATURES: Final = [
    {
        "category": "Базовые механики",
        "feature": "Props / defineProps",
        "react_to_vue": "supported",
        "vue_to_react": "supported",
        "note": "Простые типизированные props и callback props переводятся между интерфейсами.",
    },
    {
        "category": "Базовые механики",
        "feature": "useState ↔ ref",
        "react_to_vue": "supported",
        "vue_to_react": "supported",
        "note": "Простое состояние и обновление значения покрыты конвертером; сложные паттерны setter проверяются отдельно.",
    },
    {
        "category": "Базовые механики",
        "feature": "reactive object",
        "react_to_vue": "partial",
        "vue_to_react": "partial",
        "note": "Vue → React принимает object literal; вложенные мутации не поддерживаются. React → Vue требует ручной проверки модели обновлений.",
    },
    {
        "category": "Базовые механики",
        "feature": "computed / производные значения",
        "react_to_vue": "unsupported",
        "vue_to_react": "partial",
        "note": "Vue computed пересчитывается во время React render, поэтому memoization и object identity могут отличаться. React useMemo пока не имеет прямого эквивалента.",
    },
    {
        "category": "Эффекты и lifecycle",
        "feature": "useEffect / watch с зависимостями",
        "react_to_vue": "partial",
        "vue_to_react": "partial",
        "note": "Преобразуется в watch / React useEffect, но timing, flush, deep observation и планирование callback различаются.",
    },
    {
        "category": "Эффекты и lifecycle",
        "feature": "Эффект без списка зависимостей",
        "react_to_vue": "partial",
        "vue_to_react": "partial",
        "note": "React useEffect без списка зависимостей и Vue watchEffect имеют разные правила отслеживания и повторного запуска.",
    },
    {
        "category": "Эффекты и lifecycle",
        "feature": "onMounted / onUnmounted",
        "react_to_vue": "partial",
        "vue_to_react": "partial",
        "note": "Сопоставляется с lifecycle/effect API, но момент DOM commit и cleanup может отличаться.",
    },
    {
        "category": "Хуки и контекст",
        "feature": "Локальный пользовательский useX hook",
        "react_to_vue": "partial",
        "vue_to_react": "partial",
        "note": "Исходное тело локальной функции анализируется. Переносятся известные state/composable вызовы; сторонние API и неизвестные hooks требуют проверки.",
    },
    {
        "category": "Хуки и контекст",
        "feature": "useRef ↔ template ref",
        "react_to_vue": "partial",
        "vue_to_react": "partial",
        "note": "Vue ref реактивен, React ref сам по себе не запускает render; для DOM refs требуются framework-specific детали.",
    },
    {
        "category": "Хуки и контекст",
        "feature": "useContext ↔ inject/provide",
        "react_to_vue": "partial",
        "vue_to_react": "unsupported",
        "note": "React context key/provider и Vue provide/inject требуют согласованного ручного переноса; provider API не выводится автоматически.",
    },
    {
        "category": "Server Components",
        "feature": "Async Server Components / top-level await",
        "react_to_vue": "partial",
        "vue_to_react": "partial",
        "note": "Async React-компоненты преобразуются в Vue async setup, а Vue top-level await — в async React-компонент. Требуется SSR/RSC runtime; streaming, Suspense и framework-specific data loading не переносятся.",
    },
    {
        "category": "Server Components",
        "feature": "React client/server boundaries",
        "react_to_vue": "partial",
        "vue_to_react": "unsupported",
        "note": "'use client' даёт предупреждение, но клиентская граница не имеет эквивалента в Vue; async client-компоненты и модули 'use server' отклоняются. Vue composables и React hooks внутри async Server Components не поддерживаются.",
    },
    {
        "category": "Рендеринг и события",
        "feature": "Условный рендеринг",
        "react_to_vue": "supported",
        "vue_to_react": "supported",
        "note": "JSX conditions и Vue v-if / v-else-if / v-else переводятся для обычных элементов.",
    },
    {
        "category": "Рендеринг и события",
        "feature": "События DOM",
        "react_to_vue": "partial",
        "vue_to_react": "partial",
        "note": "Имена событий сопоставляются; модификаторы, payload и различия event target требуют проверки.",
    },
    {
        "category": "Рендеринг и события",
        "feature": "Директивы v-for / сложные директивы",
        "react_to_vue": "unsupported",
        "vue_to_react": "unsupported",
        "note": "Общий цикл v-for и произвольные директивы пока не входят в покрытый набор трансформаций.",
    },
    {
        "category": "Рендеринг и события",
        "feature": "Слоты / сложные children",
        "react_to_vue": "unsupported",
        "vue_to_react": "unsupported",
        "note": "Vue slots и произвольные composition patterns JSX children нельзя безопасно вывести из простого дерева.",
    },
    {
        "category": "Неподдерживаемые случаи",
        "feature": "useReducer / неизвестный React hook",
        "react_to_vue": "unsupported",
        "vue_to_react": "unsupported",
        "note": "Если для API нет проверенного преобразования, конвертер не должен выдумывать его эквивалент.",
    },
    {
        "category": "Неподдерживаемые случаи",
        "feature": "Async effect callback / watch old-new values",
        "react_to_vue": "unsupported",
        "vue_to_react": "unsupported",
        "note": "Async callback эффекта и Vue watch callbacks, зависящие от old/new значений, требуют ручного переписывания.",
    },
]


def status_cell(status: str) -> str:
    label = STATUS_LABELS[status]
    color = STATUS_COLORS[status]
    return (
        f'<td title="{html.escape(label)}" style="background:{color};'
        'color:white;text-align:center;font-weight:600;padding:10px">'
        f"{html.escape(label)}</td>"
    )


def render_matrix(rows: list[dict[str, str]]) -> str:
    table_rows = []
    for row in rows:
        table_rows.append(
            "<tr>"
            f'<th scope="row" style="text-align:left;padding:10px">'
            f'{html.escape(row["feature"])}</th>'
            f'{status_cell(row["react_to_vue"])}'
            f'{status_cell(row["vue_to_react"])}'
            "</tr>"
        )

    return (
        '<table style="width:100%;border-collapse:collapse">'
        "<thead><tr>"
        '<th style="text-align:left;padding:10px">Механика</th>'
        '<th style="padding:10px">React → Vue</th>'
        '<th style="padding:10px">Vue → React</th>'
        "</tr></thead><tbody>"
        f'{"".join(table_rows)}'
        "</tbody></table>"
    )


st.set_page_config(page_title="React ↔ Vue compatibility", layout="wide")
st.title("Тепловая матрица React ↔ Vue")
st.caption(
    "Оценка отражает набор преобразований и ограничений текущего репозитория, "
    "а не универсальную совместимость двух framework."
)

categories = sorted({row["category"] for row in FEATURES})
selected_categories = st.multiselect(
    "Категории механик",
    options=categories,
    default=categories,
)
query = st.text_input("Фильтр по механике или пояснению").strip().casefold()

visible_rows = [
    row
    for row in FEATURES
    if row["category"] in selected_categories
    and (
        not query
        or query in row["feature"].casefold()
        or query in row["note"].casefold()
    )
]

st.markdown(render_matrix(visible_rows), unsafe_allow_html=True)

st.subheader("Пояснения")
if visible_rows:
    selected_feature = st.selectbox(
        "Выберите механику",
        options=[row["feature"] for row in visible_rows],
    )
    selected_row = next(
        row for row in visible_rows if row["feature"] == selected_feature
    )
    st.write(selected_row["note"])
else:
    st.info("По выбранным фильтрам механики не найдены.")

with st.expander("Что означают цвета"):
    st.markdown(
        "- **Зелёный** — преобразование покрыто текущей реализацией.\n"
        "- **Жёлтый** — преобразуется с ограничениями или диагностическим предупреждением.\n"
        "- **Красный** — надёжного преобразования сейчас нет."
    )
