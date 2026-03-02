/**
 * EDT Metadata Parser
 *
 * Парсит .mdo файлы (EDT формат) и возвращает ParsedMetadataObject —
 * тот же интерфейс, что и XML dump парсер (metadataParser.ts).
 *
 * Ключевые отличия EDT от XML dump:
 * - Корневой элемент: <mdclass:Catalog>, <mdclass:Document>, <mdclass:Report> и т.д.
 * - Свойства — прямые дочерние элементы (не вложены в Properties)
 * - Реквизиты: <attributes uuid="...">, ТЧ: <tabularSections uuid="...">
 * - Типы: <type><types>Boolean</types></type> вместо <Type><v8:Type>xs:boolean</v8:Type></Type>
 * - Многоязычные поля: <synonym><key>ru</key><value>Текст</value></synonym>
 */

import * as path from "path";
import { safeReadFile } from "../utils/fileUtils";
import { createXMLParser } from "../utils/xmlUtils";
import type {
    ParsedMetadataObject,
    ParsedAttribute,
    ParsedTabularSection,
    ParsedForm,
    ParsedCommand,
    ParsedPredefined,
    ParsedTypeRef,
} from "./metadataParser";

/**
 * Маппинг mdclass-тега → objectType для ParsedMetadataObject
 */
const EDT_TYPE_MAP: Record<string, string> = {
    "Catalog": "Справочник",
    "Document": "Документ",
    "InformationRegister": "Регистр сведений",
    "AccumulationRegister": "Регистр накопления",
    "AccountingRegister": "Регистр бухгалтерии",
    "CalculationRegister": "Регистр расчета",
    "Enum": "Перечисление",
    "Constant": "Константа",
    "CommonModule": "Общий модуль",
    "Report": "Отчет",
    "DataProcessor": "Обработка",
    "ChartOfCharacteristicTypes": "План видов характеристик",
    "ChartOfAccounts": "План счетов",
    "ChartOfCalculationTypes": "План видов расчета",
    "BusinessProcess": "Бизнес-процесс",
    "Task": "Задача",
    "ExchangePlan": "План обмена",
    "DocumentJournal": "Журнал документов",
    "FilterCriterion": "Критерий отбора",
    "SettingsStorage": "Хранилище настроек",
    "CommonForm": "Общая форма",
    "CommonCommand": "Общая команда",
    "CommonTemplate": "Общий макет",
    "CommonPicture": "Общая картинка",
    "SessionParameter": "Параметр сеанса",
    "Role": "Роль",
    "CommonAttribute": "Общий реквизит",
    "DefinedType": "Определяемый тип",
    "Sequence": "Последовательность",
    "DocumentNumerator": "Нумератор",
    "ScheduledJob": "Регламентное задание",
    "FunctionalOption": "Функциональная опция",
    "FunctionalOptionsParameter": "Параметр функциональных опций",
    "EventSubscription": "Подписка на событие",
    "WebService": "Web-сервис",
    "HTTPService": "HTTP-сервис",
    "WSReference": "WS-ссылка",
    "StyleItem": "Элемент стиля",
    "Style": "Стиль",
    "Language": "Язык",
    "Subsystem": "Подсистема",
    "CommandGroup": "Группа команд",
    "ExternalDataSource": "Внешний источник данных",
    "Configuration": "Конфигурация",
};

/**
 * Маппинг EDT-типов (из <types>) → формат v8:Type, используемый в XML dump.
 * Используется для нормализации типов, чтобы UI работал единообразно.
 */
const EDT_PRIMITIVE_TO_V8: Record<string, string> = {
    "String": "xs:string",
    "Boolean": "xs:boolean",
    "Number": "xs:decimal",
    "Date": "xs:dateTime",
    "UUID": "xs:string",
    "Undefined": "xs:anyType",
    "Null": "xs:anyType",
    "ValueStorage": "cfg:ValueStorage",
    "StandardPeriod": "v8:StandardPeriod",
    "StandardBeginningDate": "v8:StandardBeginningDate",
    "PointInTime": "cfg:PointInTime",
};

/**
 * Парсит .mdo файл EDT формата и возвращает ParsedMetadataObject.
 */
export async function parseEdtMetadataXml(mdoPath: string): Promise<ParsedMetadataObject> {
    console.log(`[parseEdtMetadataXml] Начало парсинга файла: ${mdoPath}`);

    const xml = await safeReadFile(mdoPath);
    const _originalXml = xml;

    // Парсим с removeNSPrefix: false — сохраняем неймспейсы для обратной записи
    const parser = createXMLParser({
        removeNSPrefix: false,
        isArray: (_name: string, jpath: string) => {
            // Элементы, которые всегда массивы в EDT .mdo
            return EDT_ARRAY_JPATHS.has(jpath) || EDT_ARRAY_LEAF_NAMES.has(jpath.split('.').pop() || '');
        },
    });
    const parsed = parser.parse(xml);

    // Определяем тип объекта из корневого элемента (mdclass:Catalog → Catalog)
    const rootKeys = Object.keys(parsed).filter(k => k.startsWith("mdclass:"));
    if (rootKeys.length === 0) {
        throw new Error(`[parseEdtMetadataXml] Не найден корневой элемент mdclass:* в ${mdoPath}`);
    }
    const rootKey = rootKeys[0]; // например "mdclass:Catalog"
    const edtTypeName = rootKey.replace("mdclass:", ""); // "Catalog"

    const obj = parsed[rootKey];
    if (!obj) {
        throw new Error(`[parseEdtMetadataXml] Корневой элемент ${rootKey} пуст в ${mdoPath}`);
    }

    const name = extractStringValue(obj.name) || path.basename(mdoPath, ".mdo");
    const objectType = EDT_TYPE_MAP[edtTypeName] || edtTypeName;

    // Свойства (properties)
    const properties = extractEdtProperties(obj, edtTypeName);

    // Реквизиты
    const userAttributes = extractEdtAttributes(obj.attributes, "Attribute");
    const resources = extractEdtAttributes(obj.resources, "Resource");
    const dimensions = extractEdtAttributes(obj.dimensions, "Dimension");
    const attributes = [...userAttributes, ...resources, ...dimensions];

    // Табличные части
    const tabularSections = extractEdtTabularSections(obj.tabularSections);

    // Формы
    const forms = extractEdtForms(obj.forms);

    // Команды
    const commands = extractEdtCommands(obj.commands);

    // Предопределённые данные — для EDT возвращаем пустой массив
    // TODO: в следующей версии — извлечение предопределённых из .mdo
    const predefined: ParsedPredefined[] = [];

    // Признаки учета (планы счетов)
    const accountingFlags = edtTypeName === 'ChartOfAccounts'
        ? extractEdtAttributes(obj.accountingFlags, 'Attribute')
        : undefined;
    const extDimensionAccountingFlags = edtTypeName === 'ChartOfAccounts'
        ? extractEdtAttributes(obj.extDimensionAccountingFlags, 'Attribute')
        : undefined;

    const result: ParsedMetadataObject = {
        objectType,
        name,
        sourcePath: mdoPath,
        properties,
        attributes,
        tabularSections,
        forms,
        commands,
        predefined,
        accountingFlags,
        extDimensionAccountingFlags,
        _originalXml,
    };

    console.log(`[parseEdtMetadataXml] Парсинг завершен. Тип: ${objectType}, Имя: ${name}, Реквизитов: ${attributes.length}, ТЧ: ${tabularSections.length}, Форм: ${forms.length}`);
    return result;
}

// ────────────────── Вспомогательные функции ──────────────────

/**
 * JPath-ы элементов, которые всегда должны быть массивами.
 */
const EDT_ARRAY_JPATHS = new Set([
    // Верхний уровень
    "mdclass:Catalog.attributes",
    "mdclass:Catalog.tabularSections",
    "mdclass:Catalog.forms",
    "mdclass:Catalog.commands",
    "mdclass:Catalog.templates",
    "mdclass:Catalog.standardAttributes",
    "mdclass:Document.attributes",
    "mdclass:Document.tabularSections",
    "mdclass:Document.forms",
    "mdclass:Document.commands",
    "mdclass:Document.templates",
    "mdclass:Document.standardAttributes",
    "mdclass:Report.attributes",
    "mdclass:Report.forms",
    "mdclass:Report.templates",
    "mdclass:Report.standardAttributes",
    "mdclass:DataProcessor.attributes",
    "mdclass:DataProcessor.tabularSections",
    "mdclass:DataProcessor.forms",
    "mdclass:DataProcessor.commands",
    "mdclass:DataProcessor.templates",
    "mdclass:DataProcessor.standardAttributes",
    "mdclass:Enum.enumValues",
    "mdclass:InformationRegister.resources",
    "mdclass:InformationRegister.attributes",
    "mdclass:InformationRegister.dimensions",
    "mdclass:InformationRegister.forms",
    "mdclass:InformationRegister.templates",
    "mdclass:InformationRegister.standardAttributes",
    "mdclass:AccumulationRegister.resources",
    "mdclass:AccumulationRegister.attributes",
    "mdclass:AccumulationRegister.dimensions",
    "mdclass:AccumulationRegister.forms",
    "mdclass:AccumulationRegister.templates",
    "mdclass:AccumulationRegister.standardAttributes",
    "mdclass:AccountingRegister.resources",
    "mdclass:AccountingRegister.attributes",
    "mdclass:AccountingRegister.dimensions",
    "mdclass:AccountingRegister.forms",
    "mdclass:AccountingRegister.standardAttributes",
    "mdclass:CalculationRegister.resources",
    "mdclass:CalculationRegister.attributes",
    "mdclass:CalculationRegister.dimensions",
    "mdclass:CalculationRegister.forms",
    "mdclass:CalculationRegister.standardAttributes",
    "mdclass:ChartOfAccounts.attributes",
    "mdclass:ChartOfAccounts.tabularSections",
    "mdclass:ChartOfAccounts.forms",
    "mdclass:ChartOfAccounts.standardAttributes",
    "mdclass:ChartOfAccounts.accountingFlags",
    "mdclass:ChartOfAccounts.extDimensionAccountingFlags",
    "mdclass:ChartOfCharacteristicTypes.attributes",
    "mdclass:ChartOfCharacteristicTypes.tabularSections",
    "mdclass:ChartOfCharacteristicTypes.forms",
    "mdclass:ChartOfCharacteristicTypes.standardAttributes",
    "mdclass:BusinessProcess.attributes",
    "mdclass:BusinessProcess.tabularSections",
    "mdclass:BusinessProcess.forms",
    "mdclass:BusinessProcess.standardAttributes",
    "mdclass:Task.attributes",
    "mdclass:Task.tabularSections",
    "mdclass:Task.forms",
    "mdclass:Task.standardAttributes",
    "mdclass:ExchangePlan.attributes",
    "mdclass:ExchangePlan.tabularSections",
    "mdclass:ExchangePlan.forms",
    "mdclass:ExchangePlan.standardAttributes",
]);

/** Имена листовых элементов, всегда являющихся массивами */
const EDT_ARRAY_LEAF_NAMES = new Set([
    "synonym",
    "types",
    "usePurposes",
    "inputByString",
]);

/**
 * Извлекает строковое значение из EDT-элемента.
 * EDT: <name>Валюты</name> парсится как { name: "Валюты" } (строка) или { name: { text: "Валюты" } }
 */
function extractStringValue(val: any): string {
    if (val === null || val === undefined) return "";
    if (typeof val === "string") return val;
    if (typeof val === "number" || typeof val === "boolean") return String(val);
    if (typeof val === "object") {
        if (val.text !== undefined) return String(val.text);
        if (val["#text"] !== undefined) return String(val["#text"]);
    }
    return "";
}

/**
 * Извлекает многоязычное поле <synonym><key>ru</key><value>Текст</value></synonym>.
 * Возвращает объект, совместимый с форматом XML dump (v8:item структура).
 */
function extractSynonym(synonymArr: any): any {
    if (!synonymArr) return undefined;
    const items = Array.isArray(synonymArr) ? synonymArr : [synonymArr];
    if (items.length === 0) return undefined;

    // Ищем русский вариант для display-строки
    const ruItem = items.find((i: any) => extractStringValue(i?.key) === "ru") || items[0];
    const ruValue = extractStringValue(ruItem?.value);

    // Возвращаем структуру, совместимую с XML dump (чтобы UI работал одинаково)
    // v8:item — формат XML dump: { "v8:item": { "v8:lang": "ru", "v8:content": "..." } }
    if (items.length === 1) {
        return {
            "v8:item": {
                "v8:lang": extractStringValue(ruItem?.key) || "ru",
                "v8:content": ruValue,
            }
        };
    }
    return {
        "v8:item": items.map((i: any) => ({
            "v8:lang": extractStringValue(i?.key) || "ru",
            "v8:content": extractStringValue(i?.value),
        }))
    };
}

/**
 * Извлекает основные свойства из .mdo объекта.
 */
function extractEdtProperties(obj: any, edtTypeName: string): Record<string, any> {
    const props: Record<string, any> = {};

    // Имя
    if (obj.name !== undefined) props["Name"] = extractStringValue(obj.name);

    // Синоним
    if (obj.synonym) props["Synonym"] = extractSynonym(obj.synonym);

    // Комментарий
    if (obj.comment !== undefined) props["Comment"] = extractStringValue(obj.comment);

    // UUID (из атрибута корня)
    if (obj.uuid) props["uuid"] = obj.uuid;

    // Стандартные скалярные свойства
    const scalarProps = [
        "useStandardCommands", "inputByString", "fullTextSearchOnInputByString",
        "createOnInput", "dataLockControlMode", "fullTextSearch",
        "levelCount", "foldersOnTop", "codeLength", "descriptionLength",
        "codeType", "codeAllowedLength", "defaultPresentation", "editType",
        "quickChoice", "choiceMode", "hierarchical", "limitLevelCount",
        "autonumbering", "postInPrivilegedMode", "unpostInPrivilegedMode",
        "registerRecordsDeletion", "registerRecordsWritingOnPost",
        "includeHelpInContents", "defaultObjectForm", "defaultListForm",
        "defaultChoiceForm", "defaultRecordForm", "defaultForm",
        "mainDataCompositionSchema", "defaultSettingsForm", "defaultVariantForm",
        "writeMode", "enableTotals", "enableTotalsSplitting",
        "periodicity", "informationRegisterPeriodicity",
    ];

    for (const key of scalarProps) {
        if (obj[key] !== undefined) {
            const val = obj[key];
            // Капитализируем первую букву для совместимости с XML dump Properties
            const propKey = key.charAt(0).toUpperCase() + key.slice(1);
            if (typeof val === "object" && val !== null) {
                props[propKey] = val;
            } else {
                props[propKey] = String(val);
            }
        }
    }

    // Стандартные реквизиты (как массив)
    if (obj.standardAttributes) {
        const stdAttrs = Array.isArray(obj.standardAttributes) ? obj.standardAttributes : [obj.standardAttributes];
        props["StandardAttributes"] = stdAttrs;
    }

    // ObjectPresentation, ListPresentation и т.д.
    const synProps = ["objectPresentation", "listPresentation", "explanation", "toolTip", "title"];
    for (const key of synProps) {
        if (obj[key]) {
            const propKey = key.charAt(0).toUpperCase() + key.slice(1);
            if (typeof obj[key] === "object" && obj[key]?.key !== undefined) {
                props[propKey] = extractSynonym(obj[key]);
            } else {
                props[propKey] = obj[key];
            }
        }
    }

    return props;
}

/**
 * Парсит тип из EDT формата:
 * <type>
 *   <types>Boolean</types>
 * </type>
 * или
 * <type>
 *   <types>CatalogRef.Валюты</types>
 * </type>
 * или составной тип:
 * <type>
 *   <types>String</types>
 *   <types>CatalogRef.Номенклатура</types>
 *   <stringQualifiers><length>10</length></stringQualifiers>
 * </type>
 */
function parseEdtType(typeNode: any): ParsedTypeRef | null {
    if (!typeNode) return null;

    const typesRaw = typeNode.types;
    if (!typesRaw) return null;

    const types = Array.isArray(typesRaw) ? typesRaw : [typesRaw];
    const typeStrings = types.map((t: any) => extractStringValue(t)).filter(Boolean);

    if (typeStrings.length === 0) return null;

    // Нормализуем тип EDT → v8:Type формат
    const normalizeType = (t: string): string => {
        if (EDT_PRIMITIVE_TO_V8[t]) return EDT_PRIMITIVE_TO_V8[t];
        // CatalogRef.Name → cfg:CatalogRef.Name
        if (t.includes(".") && !t.startsWith("cfg:") && !t.startsWith("xs:")) {
            return `cfg:${t}`;
        }
        return t;
    };

    if (typeStrings.length === 1) {
        const kind = normalizeType(typeStrings[0]);
        const result: ParsedTypeRef = { kind };

        // Квалификаторы
        const details = extractQualifiers(typeNode);
        if (Object.keys(details).length > 0) {
            result.details = details;
        }
        return result;
    }

    // Составной тип
    const compositeTypes = typeStrings.map((t: string) => {
        const typeObj: any = { Type: normalizeType(t) };
        // Квалификаторы добавляем только к первому типу
        return typeObj;
    });

    const details = extractQualifiers(typeNode);
    if (Object.keys(details).length > 0) {
        compositeTypes[0] = { ...compositeTypes[0], ...details };
    }

    return {
        kind: "Composite",
        details: { Type: compositeTypes },
    };
}

/**
 * Извлекает квалификаторы типа из EDT-узла.
 */
function extractQualifiers(typeNode: any): Record<string, any> {
    const details: Record<string, any> = {};

    if (typeNode.stringQualifiers) {
        const sq = typeNode.stringQualifiers;
        details.StringQualifiers = {
            Length: extractStringValue(sq.length) || "0",
            AllowedLength: extractStringValue(sq.allowedLength) || "Variable",
        };
    }
    if (typeNode.numberQualifiers) {
        const nq = typeNode.numberQualifiers;
        details.NumberQualifiers = {
            Digits: extractStringValue(nq.precision) || extractStringValue(nq.digits) || "10",
            FractionDigits: extractStringValue(nq.scale) || extractStringValue(nq.fractionDigits) || "0",
            AllowedSign: extractStringValue(nq.allowedSign) || "Any",
        };
    }
    if (typeNode.dateQualifiers) {
        const dq = typeNode.dateQualifiers;
        details.DateQualifiers = {
            DateFractions: extractStringValue(dq.dateFractions) || "DateTime",
        };
    }

    return details;
}

/**
 * Получить строку типа для отображения.
 */
function getEdtTypeDisplay(typeRef: ParsedTypeRef | null): string {
    if (!typeRef) return "Неопределено";

    let kind = typeof typeRef.kind === "string" ? typeRef.kind : String(typeRef.kind || "Unknown");
    kind = kind.replace(/^(xs|cfg|xsi):/, "");

    if (kind === "Composite") {
        const types = (typeRef.details as any)?.Type;
        if (Array.isArray(types)) {
            return types.map((t: any) => String(t.Type || "").replace(/^(xs|cfg|xsi):/, "")).join(", ");
        }
    }

    if (kind.includes(".")) return kind;
    return kind;
}

/**
 * Извлекает реквизиты из массива <attributes>.
 */
function extractEdtAttributes(attrsNode: any, childObjectKind: 'Attribute' | 'Resource' | 'Dimension'): ParsedAttribute[] {
    if (!attrsNode) return [];
    const items = Array.isArray(attrsNode) ? attrsNode : [attrsNode];

    return items.map((a: any) => {
        const uuid = a?.uuid || a?.["@_uuid"];
        const parsedType = parseEdtType(a?.type);

        // Собираем свойства реквизита
        const attrProps: Record<string, any> = {};
        if (a.name !== undefined) attrProps["Name"] = extractStringValue(a.name);
        if (a.synonym) attrProps["Synonym"] = extractSynonym(a.synonym);
        if (a.comment !== undefined) attrProps["Comment"] = extractStringValue(a.comment);
        if (a.toolTip) attrProps["ToolTip"] = extractSynonym(a.toolTip);
        if (a.type) attrProps["Type"] = a.type;
        if (a.fillChecking !== undefined) attrProps["FillChecking"] = extractStringValue(a.fillChecking);
        if (a.fullTextSearch !== undefined) attrProps["FullTextSearch"] = extractStringValue(a.fullTextSearch);
        if (a.dataHistory !== undefined) attrProps["DataHistory"] = extractStringValue(a.dataHistory);
        if (a.indexing !== undefined) attrProps["Indexing"] = extractStringValue(a.indexing);

        return {
            uuid: uuid ? String(uuid) : undefined,
            childObjectKind,
            name: extractStringValue(a?.name) || "Неизвестно",
            type: parsedType,
            typeDisplay: parsedType ? getEdtTypeDisplay(parsedType) : "Неопределено",
            properties: attrProps,
        };
    });
}

/**
 * Извлекает табличные части из массива <tabularSections>.
 */
function extractEdtTabularSections(tsNode: any): ParsedTabularSection[] {
    if (!tsNode) return [];
    const items = Array.isArray(tsNode) ? tsNode : [tsNode];

    return items.map((t: any) => ({
        uuid: t?.uuid || t?.["@_uuid"] ? String(t.uuid || t["@_uuid"]) : undefined,
        name: extractStringValue(t?.name) || "Unknown",
        attributes: extractEdtAttributes(t?.attributes, "Attribute"),
    }));
}

/**
 * Извлекает формы из массива <forms>.
 */
function extractEdtForms(formsNode: any): ParsedForm[] {
    if (!formsNode) return [];
    const items = Array.isArray(formsNode) ? formsNode : [formsNode];

    return items.map((f: any) => ({
        name: extractStringValue(f?.name) || "Unknown",
        formType: null,
    }));
}

/**
 * Извлекает команды из массива <commands>.
 */
function extractEdtCommands(commandsNode: any): ParsedCommand[] {
    if (!commandsNode) return [];
    const items = Array.isArray(commandsNode) ? commandsNode : [commandsNode];

    return items.map((c: any) => {
        const props: Record<string, any> = {};
        if (c.name !== undefined) props["Name"] = extractStringValue(c.name);
        if (c.synonym) props["Synonym"] = extractSynonym(c.synonym);
        if (c.group !== undefined) props["Group"] = extractStringValue(c.group);
        if (c.representation !== undefined) props["Representation"] = extractStringValue(c.representation);
        return {
            name: extractStringValue(c?.name) || "Unknown",
            properties: props,
        };
    });
}
