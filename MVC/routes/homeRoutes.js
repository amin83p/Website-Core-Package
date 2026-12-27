const express = require('express');
const router  = express.Router();
const homeCtrl = require('../controllers/homeController');
const headerBroadcastController = require('../controllers/headerBroadcastController');
const wordOfDayPublicController = require('../../packages/school/MVC/controllers/school/wordOfDayPublicController');
const wisdomOfDayPublicController = require('../../packages/school/MVC/controllers/school/wisdomOfDayPublicController');
const payItForwardPublicController = require('../../packages/school/MVC/controllers/school/payItForwardPublicController');
const publicPageContentSettingsDataService = require('../services/publicPageContentSettingsDataService');
const { requireAuth } = require('../middleware/authMiddleware');


router.get('/', homeCtrl.getHome);
router.get('/site-notice', headerBroadcastController.getSiteNoticePage);

router.get('/word-of-the-day', wordOfDayPublicController.showToday);
router.get('/word-of-the-day/api/:entryId/summary', wordOfDayPublicController.getReactionSummary);
router.post('/word-of-the-day/api/reaction', wordOfDayPublicController.postReaction);
router.post('/word-of-the-day/api/page-visit', wordOfDayPublicController.postPageVisit);
router.post('/word-of-the-day/api/style', requireAuth, wordOfDayPublicController.postStyle);
router.get('/word-of-the-day/api/social-export-image', requireAuth, wordOfDayPublicController.getSocialExportImage);
router.get('/word-of-the-day/:dateKey', wordOfDayPublicController.showByDate);

router.get('/wisdom-of-the-day', wisdomOfDayPublicController.showToday);
router.get('/wisdom-of-the-day/api/:entryId/summary', wisdomOfDayPublicController.getReactionSummary);
router.post('/wisdom-of-the-day/api/reaction', wisdomOfDayPublicController.postReaction);
router.post('/wisdom-of-the-day/api/page-visit', wisdomOfDayPublicController.postPageVisit);
router.post('/wisdom-of-the-day/api/style', requireAuth, wisdomOfDayPublicController.postStyle);
router.get('/wisdom-of-the-day/api/social-export-image', requireAuth, wisdomOfDayPublicController.getSocialExportImage);
router.get('/wisdom-of-the-day/:dateKey', wisdomOfDayPublicController.showByDate);

router.get('/pay-it-forward', payItForwardPublicController.showGallery);
router.get('/pay-it-forward/api/gallery', payItForwardPublicController.getGalleryPage);

router.get(['/about', 'aboutus', 'about-us'], async (req, res, next)=>{
    try {
        const publicPageContent = await publicPageContentSettingsDataService.getPublicPageContentModel();
        res.render('about',{
            title: 'About Us',
            pageCss: ['homePage.css', 'publicPages.css'],
            htmlClass: 'pte-public-root',
            bodyClass: 'pte-public-body public-zoom-centered-body',
            mainClass: 'container pte-public-main about-public-main',
            publicPageContent,
            aboutContent: publicPageContent.about,
            user: req.user
        })
    } catch (error) {
        next(error);
    }
})
router.get(['/important-notices', '/importantNotices'], async (req, res, next) => {
    try {
        const publicPageContent = await publicPageContentSettingsDataService.getPublicPageContentModel();
        res.render('importantNotices', {
            title: 'Important Notices',
            pageCss: ['homePage.css', 'publicPages.css'],
            htmlClass: 'pte-public-root',
            bodyClass: 'pte-public-body public-zoom-centered-body important-notices-public-body',
            mainClass: 'container pte-public-main important-notices-public-main',
            publicPageContent,
            importantNoticesContent: publicPageContent.importantNotices,
            user: req.user
        });
    } catch (error) {
        next(error);
    }
});

router.get(['/whatWeOffer', '/whatIOffer'], async (req, res, next)=>{
    try {
        const publicPageContent = await publicPageContentSettingsDataService.getPublicPageContentModel();
        res.render('whatIOffer',{
            title: 'Projects',
            pageCss: ['homePage.css', 'publicPages.css'],
            htmlClass: 'pte-public-root',
            bodyClass: 'pte-public-body public-zoom-centered-body projects-public-body',
            mainClass: 'container pte-public-main projects-public-main',
            publicPageContent,
            projectsContent: publicPageContent.projects,
            user: req.user
        })
    } catch (error) {
        next(error);
    }
})

router.get(['/biography', '/bio'], (req, res)=>{
    res.render('biography',{
        title: 'My Bio - Amin Paknejad',
        pageCss: ['homePage.css', 'publicPages.css'],
        htmlClass: 'pte-public-root',
        bodyClass: 'pte-public-body public-zoom-centered-body',
        mainClass: 'container pte-public-main',
        bio: null,
        user: req.user
    })
})

// router.get(['/contact', '/contactus'], (req, res)=>{
//     res.render('contact',{
//         title: 'Contact Amin',
//         user: req.user
//     })
// })

module.exports = router;
