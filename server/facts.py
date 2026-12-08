"""Version 3. Preserve mentions and resolve IDs independently of model output."""

from .repository import Row
from .domain import DTO, Value, Note
from . import inference, matching
from .repository import require
from pydantic import Field


class Fact(DTO):
    field_id: str
    value: Value
    project_id: str | None
    period: str | None
    work: str | None
    person: str | None
    source: int
    quote: Note


class Facts(DTO):
    candidates: list[Fact] = Field(max_length=250)


PROMPT = """Извлеки только фактические показатели fields из fragments, по каждому сочетанию работы и исполнителя отдельно. Извлекай ВСЕ фактические показатели из всех строк, включая трудозатраты и случаи неизвестных исполнителей и неоднозначных работ. Не пропускай факты из-за отсутствия в справочнике. Планы, цели и прогнозы исключи. Не путай месячные и накопительные факты. Не выдумывай и не вычисляй значения. Учитывай ноль. Сохрани противоречивые факты отдельно. Пропущенные поля не включай. Если проект или период не указан, возьми project_id и period из метаданных. period в формате YYYY-MM. value строго по datatype (числа без кавычек, дата YYYY-MM-DD). source — номер фрагмента от 1, quote — непрерывная дословная цитата с фактом. Примеры examples только для понимания исправлений, не источник фактов."""
MATCH = """Для сопоставления верни в work и person дословное упоминание работы и исполнителя в отчёте (явный код, если он написан, иначе точное название, даже неизвестное). Учитывай заголовки. directory — подсказки для распознавания. Не подставляй отсутствующие в тексте коды или названия. Если упоминания нет, верни null."""


def extract(config: Row, part: Row, metrics: Row) -> list[Row]:
    frames = part["fragments"]
    data = dict(
        part,
        fragments=[dict(source=n, text=f["text"]) for n, f in enumerate(frames, 1)],
    )
    fields = {f["field_id"]: f for f in part["fields"]}

    def check(parsed: Row) -> list[Row]:
        out = []
        for f in parsed["candidates"]:
            require(1 <= f["source"] <= len(frames), "Фрагмент", code="citation")
            src = frames[f["source"] - 1]
            require(f["quote"] in src["text"], "Цитата", code="citation")
            item = dict(
                field_id=f["field_id"],
                field_version=fields[f["field_id"]]["field_version"],
                value=f["value"],
                entity_key=dict(
                    project_id=f["project_id"] or data["project_id"],
                    period=f["period"] or data["period"],
                ),
                evidence=dict(fragment_id=src["id"], quote=f["quote"]),
            )
            out.append(matching.bind(item, part, f))
        return out

    return inference.call(
        config["model"], PROMPT + " " + MATCH, data, Facts, check, metrics, config
    )
