.PHONY: server-test server-race server-build server-run app-l10n app-analyze app-test worker-test

server-test:
	$(MAKE) -C server vet test

server-race:
	$(MAKE) -C server race

server-build:
	$(MAKE) -C server build

server-run:
	$(MAKE) -C server run

app-l10n:
	cd app && flutter gen-l10n

app-analyze: app-l10n
	cd app && flutter analyze

app-test: app-l10n
	cd app && flutter test

worker-test:
	cd worker && npm test
