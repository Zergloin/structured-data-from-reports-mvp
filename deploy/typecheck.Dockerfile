FROM iso-reports-app:1.0
RUN pip install --no-cache-dir mypy==1.18.2 types-jsonschema==4.26.0.20261006
CMD ["mypy","--strict"]
