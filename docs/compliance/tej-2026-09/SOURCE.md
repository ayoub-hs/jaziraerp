# TEJ XSD set — pinned 2026-09

These files are the September 2026 TEJ schema set. They are stored verbatim so
the app can validate declarations offline and so a later schema change is
visible in review.

## Provenance

- Article: <https://jibaya.tn/blog/plateforme-de-transfert-et-echange-des-donnees-fiscales-tej/>
- Archive: <https://jibaya.tn/wp-content/uploads/2026/09/plateforme-TEJ-shemas-xsd.zip>
- Downloaded: 2026-11-18
- Archive SHA-256: `8df3544dfb331b258a24c8e5e74694de753e06ba9a6d152c52e31b8f23873461`

| File | SHA-256 |
| --- | --- |
| `TEJDeclarationRS_v1.0.xsd` | `cab627ee31e2ffbb75fa36414f8639550790376817af0eca5f52087ddddbfb5f` |
| `TEJISOPaysDevises.xsd` | `7ea55379c680f3ccb58560049ca13c4aca52a563f241ef3478ec6c97020df407` |
| `TEJRSCodesOperations_v1.0.xsd` | `32e85cc1b7d80a49e1d5f7db7832c93a07bcaf773e743ea0067bbf1182d24803` |

## Verification status

- Archive downloaded and contents inspected on 2026-11-18.
- The schema declares `VersionSchema="1.0"` and uses `vc:minVersion="1.1"`.
- JIBAYA is a documentation mirror, not the tax administration. Confirm the
  current accepted version on the TEJ portal before relying on a filing.
- See `docs/compliance/tn-2026-legal-register.md` (row S1 and D14).

## Known defect in the published archive

`TEJISOPaysDevises.xsd` (line ~1580, after the `IDR` entry) contains a duplicated
`</xs:enumeration>` closing tag, so the raw archive is not well-formed XML and
`xmllint` cannot compile it as-is.

The files in this directory are kept **verbatim** for provenance. The test suite
copies them to a temporary directory and removes only that duplicated closing tag
before validating a generated declaration. The publisher/DGI should be asked to
confirm or reissue the archive; do not silently edit the pinned files.

## Validation

`xmllint` (libxml2) validates XSD 1.0. The schema's `vc:minVersion` attribute is
an XSD 1.1 versioning hint and does not change the content model used here.
Generate a declaration, then run:

```bash
xmllint --noout --schema docs/compliance/tej-2026-09/TEJDeclarationRS_v1.0.xsd \
  /path/to/declaration.xml
```

The includes resolve relative to the schema file, so keep the three files in the
same directory.
