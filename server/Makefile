GO ?= go
export CGO_ENABLED = 0

.PHONY: run build test vet race tidy

run:
	$(GO) run ./cmd/server

build:
	mkdir -p bin
	$(GO) build -o bin/bylw-server ./cmd/server

test:
	$(GO) test ./...

vet:
	$(GO) vet ./...

# The race detector needs cgo and a C compiler.
race: export CGO_ENABLED = 1
race:
	$(GO) test -race ./...

tidy:
	$(GO) mod tidy
