-- Add CMOS / Motherboard BIOS battery preset category
INSERT INTO "cop_dictionary_items" ("id", "kind", "value", "label", "parentValue", "defaultTrackingMode", "sortOrder", "active")
VALUES ('dict_cat_cmos_battery', 'category', 'cmos-battery', 'BIOS Battery (主板 BIOS 电池)', NULL, 'BULK', 140, true)
ON CONFLICT ("kind", "value") DO NOTHING;
