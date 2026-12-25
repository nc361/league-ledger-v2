FROM python:3.12-slim

WORKDIR /app
ENV IN_DOCKER=1
ENV PORT=4180
ENV PUBLIC_PORT=4180
ENV SPORTS_ECOSYSTEM_DIR=/root/.sports_ecosystem

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
RUN mkdir -p /app/data /root/.sports_ecosystem && python scripts/init_db.py

EXPOSE 4180
CMD ["python", "main.py"]
