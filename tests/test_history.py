"""Arithmetic is only meaningful for compatible numeric pairs."""

import unittest
from decimal import Decimal
from server.domain import compare


def record(value, **attrs):
    spec = dict(
        field_id="example",
        field_version=1,
        unit="ч",
        datatype="number",
        precision=2,
        description="Затрачено за месяц",
    )
    spec.update(attrs)
    return dict(definition=dict(fields=[spec]), values={"example": value})


class ComparisonTests(unittest.TestCase):
    def test_numeric_direction(self):
        for first, last, delta, percent in [
            (0.1, 0.3, "0.2", "200"),
            (20, 15, "-5", "-25"),
            (2, 0, "-2", "-100"),
            (3, 3, "0", "0"),
        ]:
            with self.subTest(first=first, last=last):
                item = compare([record(first), record(last)], 0)[0]
                self.assertEqual(Decimal(item["delta"]), Decimal(delta))
                self.assertEqual(Decimal(item["percent"]), Decimal(percent))
        for base in (0, -2):
            item = compare([record(base), record(4)], 0)[0]
            self.assertEqual(Decimal(item["delta"]), 4 - base)
            self.assertNotIn("percent", item)

    def test_no_arithmetic(self):
        inputs = [
            [record(2), record(None)],
            [record(2), dict(definition=dict(fields=[]), values={})],
            [record(v, datatype="boolean") for v in (False, True)],
            [record(v, datatype="string") for v in ("1", "5")],
            [record(2), record(3), record(4)],
        ]
        for change in (
            dict(field_version=2),
            dict(precision=1),
            dict(datatype="integer"),
            dict(unit="мин"),
            dict(description="Итого за год"),
        ):
            inputs.append([record(2), record(3, **change)])
        for rows in inputs:
            with self.subTest(rows=rows):
                item = compare(rows, 0)[0]
                self.assertNotIn("delta", item)
                self.assertNotIn("percent", item)
                self.assertEqual(
                    item["values"], [r["values"].get("example") for r in rows]
                )
