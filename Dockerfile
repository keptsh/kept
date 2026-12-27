# syntax=docker/dockerfile:1
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY *.go ./
COPY app ./app
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/kept .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/kept /kept
ENV PORT=8080
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/kept"]
