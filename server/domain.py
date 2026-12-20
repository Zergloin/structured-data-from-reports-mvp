from .repository import Row
from typing import Literal, Annotated, Any
from decimal import Decimal
from pydantic import BaseModel, ConfigDict, Field
from jsonschema import Draft202012Validator, FormatChecker
from .repository import require, digest
from math import isclose


class DTO(BaseModel):
    model_config = ConfigDict(
        extra="forbid", strict=True, str_strip_whitespace=True, allow_inf_nan=False
    )


Code = Annotated[str, Field(pattern=r"^[A-Za-z][A-Za-z0-9_\-]{0,63}$")]
Period = Annotated[str, Field(pattern=r"^[1-9]\d{3}-(0[1-9]|1[0-2])$")]
Id = Annotated[str, Field(pattern=r"^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$")]
Note = Annotated[str, Field(min_length=1, max_length=2000)]
Value = int | float | str | bool | None


class EntityKey(DTO):
    project_id: Code
    period: Period
    work_item_id: Code
    performer_id: Code


class Indicator(DTO):
    field_id: Code
    field_version: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=200)
    description: Note
    datatype: Literal["integer", "number", "boolean", "string", "date"]
    unit: str | None = None
    precision: int | None = Field(default=None, ge=0, le=9)
    required: bool
    minimum: float | None = None


class Schema(DTO):
    fields: list[Indicator] = Field(max_length=50)


class Source(DTO):
    fragment_id: Id
    quote: Note


class Candidate(DTO):
    entity_key: dict[str, str | None]
    field_id: Code
    field_version: int
    value: Value
    evidence: Source
    issue: str | None = None


class Edit(DTO):
    values: dict[str, Value]
    sources: dict[str, Source | None]
    entity_key: EntityKey
    reason: Note


class Decision(DTO):
    field_id: Code
    decision: Literal["supported", "unsupported", "missing_verified"]


class Reason(DTO):
    reason: Note


class Selection(DTO):
    record_version_ids: list[Id] = Field(min_length=1, max_length=10000)


class Comparison(Selection):
    tolerance: float = Field(default=0, ge=0)


def definition(schema: Schema, publish: bool = False) -> dict[str, Any]:
    props: dict[str, Any] = {}
    required = []
    require(not publish or schema.fields, "Добавьте хотя бы один показатель", "fields")
    for f in schema.fields:
        k = f.field_id
        require(k not in props, "Укажите уникальный код поля", k)
        numeric = f.datatype in ("number", "integer")
        if publish:
            require(
                not numeric or (f.unit and f.precision is not None),
                "Укажите единицу и точность",
                k,
            )
            require(
                numeric or (not f.unit and f.precision is None and f.minimum is None),
                "Уберите единицу и числовые ограничения",
                k,
            )
            require(
                f.datatype != "integer" or f.precision == 0,
                "Для целого укажите точность 0",
                k,
            )
        t = "string" if f.datatype == "date" else f.datatype
        props[k] = {"type": t if f.required else [t, "null"]}
        if t == "string":
            props[k]["minLength"] = 1
        if f.minimum is not None:
            props[k]["minimum"] = f.minimum
        if f.datatype == "date":
            props[k]["format"] = "date"
        if f.required:
            required.append(k)
    result = {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": props,
        "required": required,
        "additionalProperties": False,
        "fields": schema.model_dump()["fields"],
    }
    Draft202012Validator.check_schema(result)
    return result


def validate(spec: Row, values: Row, final: bool = False) -> None:
    require(
        values.keys() == spec["properties"].keys(),
        "Укажите только поля выбранной схемы",
        "values",
    )
    validator = Draft202012Validator(spec, format_checker=FormatChecker())
    for k, v in values.items():
        if not final and v is None:
            continue
        check = validator.evolve(schema=spec["properties"][k])
        require(check.is_valid(v), "Проверьте тип, диапазон и обязательность поля", k)
        f = next(i for i in spec["fields"] if i["field_id"] == k)
        if v is not None and f["precision"] is not None:
            require(
                int(Decimal(str(v)).normalize().as_tuple().exponent) >= -f["precision"],
                "Превышена точность числа",
                k,
            )


def basis(d: Row, k: str) -> str:
    return digest(
        [
            d["entity_key"],
            d["values"][k],
            d["sources"][k],
            d["document_version_id"],
            d["schema_version_id"],
        ]
    )


def compare(rows: list[Row], tol: float) -> list[Row]:
    indexes = [{f["field_id"]: f for f in r["definition"]["fields"]} for r in rows]
    result = []
    for k in sorted(set().union(*indexes)):
        fs = [i.get(k) for i in indexes]
        vs = [r["values"].get(k) for r in rows]
        delta: Row = {}
        differences = [
            title
            for attr, title in (
                ("field_version", "версия смысла"),
                ("unit", "единица измерения"),
                ("datatype", "тип"),
                ("description", "определение"),
                ("precision", "точность"),
            )
            if len({f[attr] for f in fs if f}) > 1
        ]
        if None in fs:
            status = "Нет определения"
        elif differences:
            status = "Несопоставимо · " + ", ".join(differences)
        elif None in vs:
            status = "Нет значения"
        else:
            numeric = indexes[0][k]["datatype"] in ("integer", "number")
            equal = all(
                (isclose(a, b, abs_tol=tol, rel_tol=0) if numeric and tol else a == b)
                for i, a in enumerate(vs)
                for b in vs[i + 1 :]
            )
            status = "Совпадают" if equal else "Различаются"
            if numeric and len(vs) == 2:
                # The order of the selection defines the base and result.
                base, end = (Decimal(str(v)) for v in vs)
                difference = end - base
                delta["delta"] = format(difference, "f")
                if base > 0:
                    delta["percent"] = format(difference * 100 / base, "f")
        result.append(dict(field_id=k, values=vs, status=status, **delta))
    return result
