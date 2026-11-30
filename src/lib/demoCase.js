// A clearly-labelled FICTIONAL demonstration case for the Case Lab.
// 3 decision points, two distinct routes (neoadjuvant vs upfront surgery),
// one shared step, two endings, faculty explanations and references.

export const demoCaseMeta = {
  title: 'DEMO — Early HER2-positive breast cancer: the first decisions',
  description: 'A fictional demonstration case showing how the Case Lab works: branching decisions, feedback, confidence ratings and multiple endings. All patient details are invented.',
  cancer_type: 'Breast',
  topic: 'Early HER2-positive disease',
  difficulty: 'Intermediate',
  est_minutes: 15,
  author_name: 'OncoAgora Faculty (demo)',
  is_demo: true,
  fiction_confirmed: true
}

export const demoCaseGraph = {
  startId: 's1',
  feedbackMode: 'immediate',
  steps: {
    s1: {
      id: 's1', kind: 'info', infoType: 'presentation', title: 'Patient presentation', next: 's2', image: null, refs: '',
      body: 'FICTIONAL CASE FOR DEMONSTRATION.\n\nA 44-year-old premenopausal woman presents with a self-detected right breast lump of 6 weeks’ duration. No nipple discharge, no skin changes. No family history of breast or ovarian cancer. ECOG performance status 0.\n\nOn examination: a firm 3.5 cm mass in the upper outer quadrant of the right breast and a single mobile ipsilateral axillary node.'
    },
    s2: {
      id: 's2', kind: 'info', infoType: 'investigations', title: 'Work-up results', next: 'd1', image: null,
      refs: 'AJCC Cancer Staging Manual, 8th edition',
      body: 'Core biopsy: invasive carcinoma of no special type, grade 2.\nER 60%, PR 20%, HER2 IHC 3+ (confirmed amplified), Ki-67 35%.\nAxillary node FNA: metastatic carcinoma.\nStaging: cT2 N1 M0. Echocardiogram: LVEF 62%.'
    },
    d1: {
      id: 'd1', kind: 'decision', infoType: 'presentation', title: 'What is your next step?', image: null, refs: '', body: 'The tumour board asks for your recommendation.',
      askExplanation: true, askConfidence: true, showPeers: true,
      options: [
        { id: 'd1a', label: 'Neoadjuvant chemotherapy + dual HER2 blockade, then surgery', dest: 'n1', approved: true,
          feedback: 'Correct. For cT2 N1 HER2-positive disease, neoadjuvant systemic therapy is preferred: it downstages the tumour and the response (pCR vs residual disease) guides adjuvant therapy.' },
        { id: 'd1b', label: 'Upfront surgery, decide systemic therapy afterwards', dest: 'surg1', approved: true,
          feedback: 'Acceptable in selected cases, but you lose the in-vivo response information that would let you tailor adjuvant therapy. See how this route plays out.' },
        { id: 'd1c', label: 'Order a 21-gene recurrence score to guide chemotherapy', dest: 'n1', approved: false,
          feedback: 'Genomic assays are validated for ER-positive, HER2-NEGATIVE disease. In HER2-positive cancer they do not guide therapy — anti-HER2 treatment plus chemotherapy is indicated regardless. We will proceed with neoadjuvant therapy.' }
      ]
    },
    n1: {
      id: 'n1', kind: 'info', infoType: 'explanation', title: 'Neoadjuvant route', next: 'd2', image: null,
      refs: 'ESMO Early Breast Cancer Clinical Practice Guideline',
      body: 'SHARED ROUTE — reached from more than one option (this is the Case Lab’s shared-step feature).\n\nThe patient receives neoadjuvant chemotherapy with dual HER2 blockade. Treatment is well tolerated. Imaging shows an excellent response, and she proceeds to breast-conserving surgery with sentinel node assessment.\n\nFinal pathology: pathological complete response (pCR) — no residual invasive disease in breast or nodes.'
    },
    d2: {
      id: 'd2', kind: 'decision', infoType: 'presentation', title: 'Adjuvant anti-HER2 therapy after pCR?', image: null, refs: '', body: 'She has achieved a pCR after neoadjuvant therapy.',
      askExplanation: false, askConfidence: true, showPeers: true,
      options: [
        { id: 'd2a', label: 'Complete one year of HER2-directed therapy', dest: 'shared1', approved: true,
          feedback: 'Correct. After pCR, completing the planned year of anti-HER2 therapy (with endocrine therapy for ER-positive disease) is the standard.' },
        { id: 'd2b', label: 'Switch to T-DM1 for 14 cycles', dest: 'shared1', approved: false,
          feedback: 'T-DM1 is the standard for RESIDUAL invasive disease after neoadjuvant therapy (KATHERINE), not after pCR. After pCR, complete the planned anti-HER2 year.' }
      ]
    },
    surg1: {
      id: 'surg1', kind: 'info', infoType: 'pathology', title: 'Post-operative findings', next: 'd3', image: null, refs: '',
      body: 'Upfront surgery route.\n\nShe undergoes breast-conserving surgery and axillary dissection. Final pathology: 3.2 cm grade 2 invasive carcinoma, 2/14 nodes positive (pT2 pN1a), margins clear. ER 60%, HER2 3+ unchanged.'
    },
    d3: {
      id: 'd3', kind: 'decision', infoType: 'presentation', title: 'Adjuvant systemic therapy?', image: null, refs: '', body: 'She recovers well from surgery and returns to discuss adjuvant treatment.',
      askExplanation: false, askConfidence: false,
      options: [
        { id: 'd3a', label: 'Adjuvant chemotherapy + anti-HER2 therapy, then endocrine therapy', dest: 'shared1', approved: true,
          feedback: 'Correct. Node-positive HER2-positive disease requires chemotherapy with HER2-directed therapy, followed by endocrine therapy for ER-positive disease.' },
        { id: 'd3b', label: 'Endocrine therapy alone — she is ER-positive', dest: 'e2', approved: false,
          feedback: 'Endocrine therapy alone ignores the HER2-driven biology and substantially undertreats node-positive disease. See where this ending leads.' }
      ]
    },
    shared1: {
      id: 'shared1', kind: 'info', infoType: 'explanation', title: 'Faculty explanation (shared step)', next: 'e1', image: null,
      refs: 'KATHERINE trial — N Engl J Med 2019;380:617-628\nAPT trial — N Engl J Med 2015;372:134-141',
      body: 'This step is shared by both management routes.\n\nKey teaching points:\n\n1. HER2 status dictates systemic therapy irrespective of hormone receptors — anti-HER2 therapy plus chemotherapy is the backbone.\n\n2. The neoadjuvant route converts response into information: pCR → complete the anti-HER2 year; residual disease → escalate (T-DM1 per KATHERINE).\n\n3. Upfront surgery remains reasonable for small, clinically node-negative tumours, where de-escalated regimens can be considered.'
    },
    e1: {
      id: 'e1', kind: 'ending', infoType: 'summary', title: 'Ending — guideline-concordant care', image: null,
      refs: 'ESMO Early Breast Cancer Clinical Practice Guideline',
      body: 'Your route delivered guideline-concordant care for early HER2-positive breast cancer.\n\nShe completes HER2-directed therapy, starts adjuvant endocrine therapy with ovarian function discussion, and enters surveillance.\n\nThis is a FICTIONAL demonstration case. Simulated outcomes are educational and are not predictions for real patients.'
    },
    e2: {
      id: 'e2', kind: 'ending', infoType: 'summary', title: 'Ending — undertreatment', image: null, refs: '',
      body: 'Endocrine therapy alone leaves HER2-driven, node-positive disease undertreated, with a substantially higher risk of recurrence.\n\nIn the Case Lab you can now explore the alternative pathways to see how the optimal route differs.\n\nThis is a FICTIONAL demonstration case. Simulated outcomes are educational and are not predictions for real patients.'
    }
  }
}
