/**
 * EDT Metadata Serializer
 *
 * Применяет изменения из ParsedMetadataObject к исходному .mdo XML файлу.
 * Стратегия: patch поверх _originalXml через xmldom DOM-манипуляции.
 * Это сохраняет все неизвестные парсеру элементы (producedTypes, standardAttributes, и т.д.).
 */

import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import type { ParsedMetadataObject, ParsedAttribute, ParsedTabularSection } from './metadataParser';

/**
 * Применяет изменения из модифицированного ParsedMetadataObject к исходному .mdo XML.
 *
 * @param originalXml  Исходный XML-текст .mdo файла
 * @param modified     Изменённый объект из редактора
 * @returns Обновлённый XML-текст
 */
export function applyChangesToMdoXml(
    originalXml: string,
    modified: ParsedMetadataObject,
): string {
    // Удаляем BOM если есть
    let cleanXml = originalXml;
    if (originalXml.charCodeAt(0) === 0xFEFF) {
        cleanXml = originalXml.slice(1);
    }

    const parser = new DOMParser({
        locator: {},
        errorHandler: {
            warning: () => {},
            error: (e: any) => console.error('[edtSerializer] XML error:', e),
            fatalError: (e: any) => { throw new Error(`XML parse error: ${e}`); },
        },
    });

    const doc = parser.parseFromString(cleanXml, 'text/xml');
    const root = doc.documentElement;
    if (!root) {
        throw new Error('[edtSerializer] Корневой элемент не найден');
    }

    // Обновляем простые свойства
    updateSimpleProperties(root, modified);

    // Обновляем реквизиты
    updateAttributes(root, modified);

    // Обновляем табличные части
    updateTabularSections(root, modified);

    // Сериализуем обратно в строку
    const serializer = new XMLSerializer();
    let result = serializer.serializeToString(doc);

    // Восстанавливаем BOM если был
    if (originalXml.charCodeAt(0) === 0xFEFF) {
        result = '\uFEFF' + result;
    }

    return result;
}

// ────────────────── DOM helpers ──────────────────

/**
 * Находит первый дочерний элемент с указанным тегом (без учёта namespace).
 */
function findChildElement(parent: Element, tagName: string): Element | null {
    for (let i = 0; i < parent.childNodes.length; i++) {
        const child = parent.childNodes[i];
        if (child.nodeType === 1) { // ELEMENT_NODE
            const el = child as Element;
            if (el.localName === tagName || el.tagName === tagName) {
                return el;
            }
        }
    }
    return null;
}

/**
 * Находит все дочерние элементы с указанным тегом.
 */
function findChildElements(parent: Element, tagName: string): Element[] {
    const result: Element[] = [];
    for (let i = 0; i < parent.childNodes.length; i++) {
        const child = parent.childNodes[i];
        if (child.nodeType === 1) {
            const el = child as Element;
            if (el.localName === tagName || el.tagName === tagName) {
                result.push(el);
            }
        }
    }
    return result;
}

/**
 * Получает текстовое содержимое первого дочернего элемента с указанным тегом.
 */
function getChildText(parent: Element, tagName: string): string | null {
    const el = findChildElement(parent, tagName);
    if (!el) return null;
    return el.textContent;
}

/**
 * Устанавливает текстовое содержимое дочернего элемента. Создаёт элемент если его нет.
 */
function setChildText(doc: Document, parent: Element, tagName: string, value: string, insertBefore?: Element | null): void {
    let el = findChildElement(parent, tagName);
    if (!el) {
        el = doc.createElement(tagName);
        if (insertBefore) {
            parent.insertBefore(el, insertBefore);
        } else {
            parent.appendChild(el);
        }
        // Добавляем перенос строки для форматирования
        parent.insertBefore(doc.createTextNode('\n  '), el);
    }
    // Очищаем текущее содержимое
    while (el.firstChild) {
        el.removeChild(el.firstChild);
    }
    el.appendChild(doc.createTextNode(value));
}

/**
 * Обновляет или создаёт synonym-элементы.
 * EDT формат: <synonym><key>ru</key><value>Текст</value></synonym>
 */
function updateSynonym(doc: Document, parent: Element, tagName: string, synonymValue: any): void {
    if (synonymValue === undefined) return;

    // Извлекаем текст из v8:item структуры (формат UI-редактора)
    let textValue: string | undefined;
    if (typeof synonymValue === 'string') {
        textValue = synonymValue;
    } else if (synonymValue && typeof synonymValue === 'object') {
        const item = synonymValue['v8:item'];
        if (item) {
            if (Array.isArray(item)) {
                const ruItem = item.find((i: any) => i['v8:lang'] === 'ru') || item[0];
                textValue = ruItem?.['v8:content'] || '';
            } else {
                textValue = item['v8:content'] || '';
            }
        }
    }

    if (textValue === undefined) return;

    // Находим существующие synonym-элементы для ru
    const synonymElements = findChildElements(parent, tagName);
    let ruSynonymEl: Element | null = null;

    for (const synEl of synonymElements) {
        const key = getChildText(synEl, 'key');
        if (key === 'ru') {
            ruSynonymEl = synEl;
            break;
        }
    }

    if (ruSynonymEl) {
        // Обновляем существующий
        const valueEl = findChildElement(ruSynonymEl, 'value');
        if (valueEl) {
            while (valueEl.firstChild) valueEl.removeChild(valueEl.firstChild);
            valueEl.appendChild(doc.createTextNode(textValue));
        }
    } else if (textValue.trim()) {
        // Создаём новый synonym-элемент
        const synEl = doc.createElement(tagName);
        const keyEl = doc.createElement('key');
        keyEl.appendChild(doc.createTextNode('ru'));
        const valEl = doc.createElement('value');
        valEl.appendChild(doc.createTextNode(textValue));

        synEl.appendChild(doc.createTextNode('\n    '));
        synEl.appendChild(keyEl);
        synEl.appendChild(doc.createTextNode('\n    '));
        synEl.appendChild(valEl);
        synEl.appendChild(doc.createTextNode('\n  '));

        // Вставляем после <name>
        const nameEl = findChildElement(parent, 'name');
        if (nameEl && nameEl.nextSibling) {
            parent.insertBefore(doc.createTextNode('\n  '), nameEl.nextSibling);
            parent.insertBefore(synEl, nameEl.nextSibling);
        } else {
            parent.appendChild(doc.createTextNode('\n  '));
            parent.appendChild(synEl);
        }
    }
}

// ────────────────── Обновление свойств ──────────────────

/**
 * Обновляет простые свойства корневого элемента (.mdo).
 */
function updateSimpleProperties(root: Element, modified: ParsedMetadataObject): void {
    const doc = root.ownerDocument!;
    const props = modified.properties;
    if (!props) return;

    // Name
    if (props.Name !== undefined) {
        setChildText(doc, root, 'name', String(props.Name));
    }

    // Synonym
    if (props.Synonym !== undefined) {
        updateSynonym(doc, root, 'synonym', props.Synonym);
    }

    // Comment
    if (props.Comment !== undefined) {
        const val = String(props.Comment);
        if (val) {
            setChildText(doc, root, 'comment', val);
        }
    }

    // Скалярные свойства
    const scalarMapping: Record<string, string> = {
        UseStandardCommands: 'useStandardCommands',
        FullTextSearchOnInputByString: 'fullTextSearchOnInputByString',
        CreateOnInput: 'createOnInput',
        DataLockControlMode: 'dataLockControlMode',
        FullTextSearch: 'fullTextSearch',
        LevelCount: 'levelCount',
        FoldersOnTop: 'foldersOnTop',
        CodeLength: 'codeLength',
        DescriptionLength: 'descriptionLength',
        CodeType: 'codeType',
        CodeAllowedLength: 'codeAllowedLength',
        DefaultPresentation: 'defaultPresentation',
        EditType: 'editType',
        QuickChoice: 'quickChoice',
        ChoiceMode: 'choiceMode',
        Hierarchical: 'hierarchical',
        LimitLevelCount: 'limitLevelCount',
        Autonumbering: 'autonumbering',
        PostInPrivilegedMode: 'postInPrivilegedMode',
        UnpostInPrivilegedMode: 'unpostInPrivilegedMode',
        WriteMode: 'writeMode',
        EnableTotals: 'enableTotals',
        EnableTotalsSplitting: 'enableTotalsSplitting',
        Periodicity: 'periodicity',
        InformationRegisterPeriodicity: 'informationRegisterPeriodicity',
        IncludeHelpInContents: 'includeHelpInContents',
    };

    for (const [uiKey, xmlKey] of Object.entries(scalarMapping)) {
        if (props[uiKey] !== undefined) {
            const existing = findChildElement(root, xmlKey);
            if (existing) {
                // Обновляем существующий
                while (existing.firstChild) existing.removeChild(existing.firstChild);
                existing.appendChild(doc.createTextNode(String(props[uiKey])));
            }
            // Не создаём новые скалярные элементы — они могут иметь специфическое расположение
        }
    }

    // Многоязычные свойства
    const synMapping: Record<string, string> = {
        ObjectPresentation: 'objectPresentation',
        ListPresentation: 'listPresentation',
        Explanation: 'explanation',
        ToolTip: 'toolTip',
    };

    for (const [uiKey, xmlKey] of Object.entries(synMapping)) {
        if (props[uiKey] !== undefined) {
            updateSynonym(doc, root, xmlKey, props[uiKey]);
        }
    }
}

// ────────────────── Обновление реквизитов ──────────────────

/**
 * Обновляет реквизиты (<attributes>) в .mdo DOM.
 */
function updateAttributes(root: Element, modified: ParsedMetadataObject): void {
    if (modified.attributes === undefined) return;

    const doc = root.ownerDocument!;
    const modifiedAttrs = Array.isArray(modified.attributes) ? modified.attributes : [];

    // Группируем по childObjectKind
    const userAttrs = modifiedAttrs.filter(a => !a.childObjectKind || a.childObjectKind === 'Attribute');
    const resources = modifiedAttrs.filter(a => a.childObjectKind === 'Resource');
    const dimensions = modifiedAttrs.filter(a => a.childObjectKind === 'Dimension');

    updateAttributeGroup(root, doc, 'attributes', userAttrs);
    updateAttributeGroup(root, doc, 'resources', resources);
    updateAttributeGroup(root, doc, 'dimensions', dimensions);
}

function updateAttributeGroup(root: Element, doc: Document, xmlTagName: string, attrs: ParsedAttribute[]): void {
    const existingElements = findChildElements(root, xmlTagName);

    // Строим карту существующих элементов по имени
    const existingByName = new Map<string, Element>();
    for (const el of existingElements) {
        const name = getChildText(el, 'name');
        if (name) existingByName.set(name, el);
    }

    for (const attr of attrs) {
        const existingEl = existingByName.get(attr.name);
        if (existingEl) {
            // Обновляем существующий реквизит
            updateAttributeElement(doc, existingEl, attr);
            existingByName.delete(attr.name);
        }
        // Новые реквизиты не создаём через DOM — это слишком рискованно
        // (нужны producedTypes, uuid, правильное расположение)
    }

    // Удалённые реквизиты: если их нет в modified — удаляем из DOM
    // Но только если в modified пришёл полный список (а не пустой массив из-за бага)
    // Пока безопаснее НЕ удалять — только обновлять существующие
}

function updateAttributeElement(doc: Document, el: Element, attr: ParsedAttribute): void {
    // Обновляем имя
    if (attr.name) {
        setChildText(doc, el, 'name', attr.name);
    }

    // Обновляем синоним
    if (attr.properties?.Synonym !== undefined) {
        updateSynonym(doc, el, 'synonym', attr.properties.Synonym);
    }

    // Обновляем тип
    if (attr.type) {
        updateTypeElement(doc, el, attr.type);
    }

    // Обновляем комментарий
    if (attr.properties?.Comment !== undefined) {
        const val = String(attr.properties.Comment);
        if (val) setChildText(doc, el, 'comment', val);
    }

    // Скалярные свойства реквизита
    const scalarProps: Record<string, string> = {
        FillChecking: 'fillChecking',
        FullTextSearch: 'fullTextSearch',
        DataHistory: 'dataHistory',
        Indexing: 'indexing',
    };
    for (const [uiKey, xmlKey] of Object.entries(scalarProps)) {
        if (attr.properties?.[uiKey] !== undefined) {
            const existing = findChildElement(el, xmlKey);
            if (existing) {
                while (existing.firstChild) existing.removeChild(existing.firstChild);
                existing.appendChild(doc.createTextNode(String(attr.properties[uiKey])));
            }
        }
    }
}

/**
 * Обновляет элемент <type> для реквизита.
 * EDT: <type><types>Boolean</types></type>
 */
function updateTypeElement(doc: Document, parent: Element, typeRef: any): void {
    if (!typeRef) return;

    const typeEl = findChildElement(parent, 'type');
    if (!typeEl) return; // Не создаём тип с нуля

    // Маппинг v8:Type → EDT type name
    const v8ToEdt: Record<string, string> = {
        'xs:string': 'String',
        'xs:boolean': 'Boolean',
        'xs:decimal': 'Number',
        'xs:dateTime': 'Date',
        'cfg:ValueStorage': 'ValueStorage',
        'v8:StandardPeriod': 'StandardPeriod',
        'v8:StandardBeginningDate': 'StandardBeginningDate',
        'cfg:PointInTime': 'PointInTime',
    };

    const normalizeToEdt = (kind: string): string => {
        if (v8ToEdt[kind]) return v8ToEdt[kind];
        // cfg:CatalogRef.Name → CatalogRef.Name
        if (kind.startsWith('cfg:')) return kind.slice(4);
        return kind;
    };

    // Определяем список типов из typeRef
    let typeStrings: string[] = [];

    if (typeRef.kind === 'Composite' && typeRef.details?.Type) {
        const types = Array.isArray(typeRef.details.Type) ? typeRef.details.Type : [typeRef.details.Type];
        typeStrings = types.map((t: any) => normalizeToEdt(String(t.Type || t)));
    } else if (typeRef.kind) {
        typeStrings = [normalizeToEdt(String(typeRef.kind))];
    }

    if (typeStrings.length === 0) return;

    // Обновляем <types> элементы внутри <type>
    const existingTypes = findChildElements(typeEl, 'types');

    // Обновляем существующие или добавляем новые
    for (let i = 0; i < typeStrings.length; i++) {
        if (i < existingTypes.length) {
            // Обновляем существующий
            while (existingTypes[i].firstChild) existingTypes[i].removeChild(existingTypes[i].firstChild as Node);
            existingTypes[i].appendChild(doc.createTextNode(typeStrings[i]));
        } else {
            // Добавляем новый
            const newTypesEl = doc.createElement('types');
            newTypesEl.appendChild(doc.createTextNode(typeStrings[i]));
            typeEl.appendChild(doc.createTextNode('\n      '));
            typeEl.appendChild(newTypesEl);
        }
    }

    // Удаляем лишние <types> если типов стало меньше
    for (let i = typeStrings.length; i < existingTypes.length; i++) {
        typeEl.removeChild(existingTypes[i]);
    }
}

// ────────────────── Обновление табличных частей ──────────────────

/**
 * Обновляет табличные части (<tabularSections>) в .mdo DOM.
 */
function updateTabularSections(root: Element, modified: ParsedMetadataObject): void {
    if (modified.tabularSections === undefined) return;

    const doc = root.ownerDocument!;
    const modifiedTS = Array.isArray(modified.tabularSections) ? modified.tabularSections : [];

    const existingElements = findChildElements(root, 'tabularSections');

    // Карта по имени
    const existingByName = new Map<string, Element>();
    for (const el of existingElements) {
        const name = getChildText(el, 'name');
        if (name) existingByName.set(name, el);
    }

    for (const ts of modifiedTS) {
        const existingEl = existingByName.get(ts.name);
        if (existingEl) {
            updateTabularSectionElement(doc, existingEl, ts);
        }
    }
}

function updateTabularSectionElement(doc: Document, el: Element, ts: ParsedTabularSection): void {
    // Обновляем имя ТЧ
    if (ts.name) {
        setChildText(doc, el, 'name', ts.name);
    }

    // Обновляем реквизиты ТЧ
    if (ts.attributes) {
        const existingAttrs = findChildElements(el, 'attributes');
        const existingByName = new Map<string, Element>();
        for (const attrEl of existingAttrs) {
            const name = getChildText(attrEl, 'name');
            if (name) existingByName.set(name, attrEl);
        }

        for (const attr of ts.attributes) {
            const existingAttrEl = existingByName.get(attr.name);
            if (existingAttrEl) {
                updateAttributeElement(doc, existingAttrEl, attr);
            }
        }
    }
}
